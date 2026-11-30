import "server-only";

import { z } from "zod";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { createClient } from "@/lib/supabase/server";
import { instantToDateOnly } from "@/lib/calendar";
import { loadAllRows } from "@/data/queries/all-rows";
import { readPage, readText } from "./shared";

const workNotificationTypes = [
  "time_off_request_submitted", "time_off_request_approved", "time_off_request_rejected", "time_off_request_cancelled",
  "task_assigned", "task_details_changed", "task_review_requested", "task_review_approved", "task_rework_requested", "task_completed",
  "calendar_event_invitation", "calendar_event_updated", "calendar_event_cancelled", "calendar_event_assigned",
] as const;

export const listWorkNotificationsInput = readPage.extend({
  since: z.string().datetime({ offset: true }).optional(),
  until: z.string().datetime({ offset: true }).optional(),
  readState: z.enum(["all", "read", "unread"]).default("all"),
}).refine(({ since, until }) => !since || !until || Date.parse(since) < Date.parse(until), {
  message: "The notification window must end after it starts.",
  path: ["until"],
});

export async function listWorkNotifications(
  input: z.input<typeof listWorkNotificationsInput> = {},
  options: { includeTimeOff?: boolean; notificationId?: string } = {},
) {
  const { limit, offset, since, until, readState } = listWorkNotificationsInput.parse(input);
  const includeTimeOff = options.includeTimeOff ?? true;
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return { items: [], total: 0, nextOffset: null };

  const client = await createClient();
  const queryFor = () => {
    let query = client.from("notifications")
      .select("id,notification_type,read_at,created_at,entity_type,entity_id")
      .eq("studio_id", access.membership.studio_id)
      .eq("recipient_id", access.membership.authenticatedUserId)
      .in("notification_type", includeTimeOff ? [...workNotificationTypes] : workNotificationTypes.filter((type) => !type.startsWith("time_off_")));
    if (options.notificationId) query = query.eq("id", options.notificationId);
    if (since) query = query.gte("created_at", since);
    if (until) query = query.lt("created_at", until);
    if (readState === "unread") query = query.is("read_at", null);
    if (readState === "read") query = query.not("read_at", "is", null);
    return query;
  };
  const items = await loadAllRows((from, to) => queryFor().order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, to));
  if (items.error) throw new Error("Unable to load work notifications.", { cause: items.error });

  const rows = items.data ?? [];
  const taskIds = [...new Set(rows.flatMap((row) => row.notification_type.startsWith("task_") && row.entity_type === "task" && row.entity_id ? [row.entity_id] : []))];
  const eventIds = [...new Set(rows.flatMap((row) => row.notification_type.startsWith("calendar_") && row.entity_type === "calendar_event" && row.entity_id ? [row.entity_id] : []))];
  const chunks = <T,>(values: T[]) => Array.from({ length: Math.ceil(values.length / 100) }, (_, index) => values.slice(index * 100, (index + 1) * 100));
  const [taskResults, eventResults] = await Promise.all([
    Promise.all(chunks(taskIds).map((ids) => client.from("tasks").select("id,title,project_id").in("id", ids))),
    Promise.all(chunks(eventIds).map((ids) => client.from("calendar_events").select("id,title,starts_at,event_type,recruiting_cycle_id,cancelled_at").in("id", ids)
      .eq("studio_id", access.membership.studio_id).is("recruiting_cycle_id", null).neq("event_type", "interview"))),
  ]);
  const targetError = [...taskResults, ...eventResults].find((result) => result.error)?.error;
  if (targetError) throw new Error("Unable to verify notification targets.", { cause: targetError });
  const readableTasks = new Map(taskResults.flatMap((result) => (result.data ?? []).map((task) => [task.id, { projectId: task.project_id, title: task.title }] as const)));
  const readableEvents = new Map(eventResults.flatMap((result) => (result.data ?? []).map((event) => [event.id, { startsAt: event.starts_at, title: event.title, cancelled: event.cancelled_at !== null }] as const)));
  const visibleRows = rows.filter((row) => {
    if (row.notification_type.startsWith("time_off_request_")) return true;
    if (row.notification_type.startsWith("task_")) return row.entity_type === "task" && row.entity_id !== null && readableTasks.has(row.entity_id);
    if (row.notification_type.startsWith("calendar_")) return row.entity_type === "calendar_event" && row.entity_id !== null && readableEvents.has(row.entity_id);
    return false;
  });

  return {
    since: since ?? null,
    until: until ?? null,
    readState,
    total: visibleRows.length,
    unread: visibleRows.filter((row) => row.read_at === null).length,
    items: visibleRows.slice(offset, offset + limit).map((row) => {
      const type = row.notification_type;
      const category = type.startsWith("task_") ? "task" : type.startsWith("calendar_") ? "calendar" : "time_off";
      const summary = notificationSummary(type);
      let href: string | null = category === "time_off" ? "/calendar" : null;
      let subject: string | null = null;
      if (category === "task" && row.entity_id) {
        const task = readableTasks.get(row.entity_id);
        if (task) {
          href = `/projects/${task.projectId}?task=${row.entity_id}`;
          subject = readText(task.title, 160);
        }
      }
      if (category === "calendar" && row.entity_id) {
        const event = readableEvents.get(row.entity_id);
        if (event) {
          if (!event.cancelled) href = `/calendar?event=${row.entity_id}&date=${instantToDateOnly(event.startsAt)}`;
          subject = readText(event.title, 160);
        }
      }
      // Preserve page shape while withholding stale, CRM, and inaccessible target details.
      return { id: row.id, type, category, summary, subject, href, readAt: row.read_at, createdAt: row.created_at };
    }),
    nextOffset: offset + limit < visibleRows.length ? offset + limit : null,
  };
}

export function notificationSummary(type: string) {
  switch (type) {
    case "time_off_request_submitted": return "Time-off request submitted";
    case "time_off_request_approved": return "Time-off request approved";
    case "time_off_request_rejected": return "Time-off request rejected";
    case "time_off_request_cancelled": return "Time-off request cancelled";
    case "task_assigned": return "Task assigned";
    case "task_details_changed": return "Task updated";
    case "task_review_requested": return "Task review requested";
    case "task_review_approved": return "Task review approved";
    case "task_rework_requested": return "Task rework requested";
    case "task_completed": return "Task completed";
    case "calendar_event_invitation": return "Calendar invitation";
    case "calendar_event_updated": return "Calendar event updated";
    case "calendar_event_cancelled": return "Calendar event cancelled";
    case "calendar_event_assigned": return "Calendar event assigned";
    default: return "Work notification";
  }
}
