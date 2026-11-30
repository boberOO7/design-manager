import "server-only";

import { z } from "zod";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { createClient } from "@/lib/supabase/server";
import { readPage } from "./shared";

export const listTimeOffInput = readPage.extend({
  start: z.string().date(),
  end: z.string().date(),
  employeeId: z.string().uuid().optional(),
  status: z.enum(["pending", "approved", "rejected", "cancelled"]).optional(),
}).refine(({ start, end }) => start <= end && (Date.parse(end) - Date.parse(start)) / 86_400_000 <= 90, {
  message: "Time-off range must be at most 90 days.",
  path: ["end"],
});

export async function listTimeOff(input: z.input<typeof listTimeOffInput>) {
  const { start, end, employeeId, status, limit, offset } = listTimeOffInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return {
    requests: { items: [], total: 0, nextOffset: null },
    teamAvailability: { items: [], total: 0, nextOffset: null },
    companyDaysOff: { items: [], total: 0, nextOffset: null },
  };

  const { membership } = access;
  const client = await createClient();
  let requestsQuery = client.from("time_off_requests")
    .select("id,user_id,start_date,end_date,start_time,end_time,all_day,status,profile:profiles!time_off_requests_user_id_fkey!inner(full_name)", { count: "exact" })
    .eq("studio_id", membership.studio_id)
    .lte("start_date", end).gte("end_date", start)
    .order("start_date").order("id");
  if (membership.system_role !== "admin") {
    if (employeeId && employeeId !== membership.authenticatedUserId) return {
      range: { start, end },
      requests: { items: [], total: 0, nextOffset: null },
      teamAvailability: { items: [], total: 0, nextOffset: null },
      companyDaysOff: { items: [], total: 0, nextOffset: null },
    };
    requestsQuery = requestsQuery.eq("user_id", membership.authenticatedUserId);
  } else if (employeeId) requestsQuery = requestsQuery.eq("user_id", employeeId);
  if (status) requestsQuery = requestsQuery.eq("status", status);
  const requestPromise = requestsQuery.range(offset, offset + limit - 1);

  const availabilityPromise = membership.system_role === "employee"
    ? client.rpc("get_calendar_coworker_availability", {
      target_studio_id: membership.studio_id,
      range_start: start,
      range_end: end,
    }, { get: true, count: "exact" }).order("start_date").order("id").range(offset, offset + limit - 1)
    : Promise.resolve({ data: [], error: null, count: 0 });

  const companyDaysPromise = client.from("studio_days_off")
    .select("id,date,end_date,name", { count: "exact" })
    .eq("studio_id", membership.studio_id)
    .lte("date", end)
    .or(`end_date.gte.${start},and(end_date.is.null,date.gte.${start})`)
    .order("date").order("id").range(offset, offset + limit - 1);

  const [requests, availability, companyDays] = await Promise.all([requestPromise, availabilityPromise, companyDaysPromise]);
  if (requests.error || availability.error || companyDays.error) {
    throw new Error("Unable to load time-off information.", { cause: requests.error ?? availability.error ?? companyDays.error });
  }

  const availabilityRows = availability.data ?? [];
  const companyDaysRows = (companyDays.data ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    startDate: row.date,
    endDate: row.end_date ?? row.date,
  }));
  const availabilityTotal = availability.count ?? availabilityRows.length;

  return {
    range: { start, end },
    requests: {
      items: (requests.data ?? []).map((row) => ({
        id: row.id,
        employee: membership.system_role === "admin" ? row.profile.full_name : null,
        startDate: row.start_date,
        endDate: row.end_date,
        startTime: row.start_time,
        endTime: row.end_time,
        allDay: row.all_day,
        status: row.status,
      })),
      total: requests.count ?? 0,
      nextOffset: offset + limit < (requests.count ?? 0) ? offset + limit : null,
    },
    teamAvailability: {
      items: availabilityRows.map((row) => ({
        id: row.id,
        employee: row.employee_name,
        startDate: row.start_date,
        endDate: row.end_date,
        startTime: row.start_time,
        endTime: row.end_time,
        allDay: row.all_day,
        label: "Out of office",
      })),
      total: availabilityTotal,
      nextOffset: offset + limit < availabilityTotal ? offset + limit : null,
    },
    companyDaysOff: {
      items: companyDaysRows,
      total: companyDays.count ?? companyDaysRows.length,
      nextOffset: offset + limit < (companyDays.count ?? companyDaysRows.length) ? offset + limit : null,
    },
  };
}
