import "server-only";

import { getActiveStudioAdmin } from "@/data/queries/active-studio-admin";
import { getRequiredTimeOffApprovalCount, getUpcomingEndDate, isUpcomingAbsence, sortPendingRequests, sortRecentDecisions, sortUpcomingAbsences, type AdministrationModel, type AdministrationRequest, type VacationPolicy } from "@/lib/administration";
import { instantToDateOnly } from "@/lib/calendar";
import { DEFAULT_WORKDAY_GUIDE } from "@/lib/workday-guide";
import { createClient } from "@/lib/supabase/server";
import { getStudioLeaderboardBonusConfig } from "@/data/queries/leaderboard-bonus-rules";

export async function getAdministrationData(): Promise<AdministrationModel | null> {
  const membership = await getActiveStudioAdmin();
  if (!membership) return null;
  const supabase = await createClient();
  const today = instantToDateOnly(new Date().toISOString());
  const upcomingEnd = getUpcomingEndDate(today);
  const select = "id, request_type, start_date, end_date, start_time, end_time, all_day, private_note, status, created_at, reviewed_at, cancelled_at, employee:profiles!time_off_requests_user_id_fkey!inner(full_name, job_title), reviewer:profiles!time_off_requests_reviewed_by_fkey(full_name), approvals:time_off_request_approvals(admin_user_id)";
  const pendingPromise = supabase.from("time_off_requests").select(select).eq("studio_id", membership.studio_id).eq("status", "pending").order("created_at").limit(50);
  const upcomingPromise = supabase.from("time_off_requests").select(select).eq("studio_id", membership.studio_id).eq("status", "approved").is("cancelled_at", null).lte("start_date", upcomingEnd).gte("end_date", today).order("start_date").limit(50);
  const recentPromise = supabase.from("time_off_requests").select(select).eq("studio_id", membership.studio_id).in("status", ["approved", "rejected", "cancelled"]).order("updated_at", { ascending: false }).limit(20);
  const policyPromise = supabase.rpc("get_studio_vacation_policy", { p_studio_id: membership.studio_id }).single();
  const workdayPromise = supabase.from("studios").select("standard_workday_minutes,workday_guide_start_minute,workday_guide_end_minute,fixed_lunch_start_minute,fixed_lunch_end_minute").eq("id", membership.studio_id).single();
  const capacityPromise = supabase.from("finance_labor_capacity_revisions").select("daily_minutes")
    .eq("studio_id", membership.studio_id).is("employee_id", null).lte("effective_from", today)
    .order("effective_from", { ascending: false }).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
  const membersPromise = supabase.from("studio_members").select("is_active, system_role").eq("studio_id", membership.studio_id).limit(500);
  const [pendingResult, upcomingResult, recentResult, membersResult, policyResult, leaderboardBonusConfig, workdayResult, capacityResult] = await Promise.all([pendingPromise, upcomingPromise, recentPromise, membersPromise, policyPromise, getStudioLeaderboardBonusConfig(membership.studio_id), workdayPromise, capacityPromise]);
  const error = [pendingResult.error, upcomingResult.error, recentResult.error, membersResult.error, policyResult.error, workdayResult.error, capacityResult.error].find(Boolean);
  if (error) throw new Error("Unable to load Administration data.", { cause: error });
  const requestIds = [...(pendingResult.data ?? []), ...(upcomingResult.data ?? []), ...(recentResult.data ?? [])].map((request) => request.id);
  const reviewNotesResult = requestIds.length
    ? await supabase.from("time_off_request_reviews").select("request_id, note").in("request_id", requestIds)
    : { data: [], error: null };
  if (reviewNotesResult.error) throw new Error("Unable to load Administration review notes.", { cause: reviewNotesResult.error });
  const reviewNoteByRequestId = new Map((reviewNotesResult.data ?? []).map((review) => [review.request_id, review.note]));
  const mapRequest = (row: NonNullable<typeof pendingResult.data>[number]): AdministrationRequest => ({
    id: row.id, employeeName: row.employee.full_name, employeeRole: row.employee.job_title, requestType: row.request_type,
    startDate: row.start_date, endDate: row.end_date, startTime: row.start_time, endTime: row.end_time, allDay: row.all_day,
    privateNote: row.private_note, reviewNote: reviewNoteByRequestId.get(row.id) ?? null, status: row.status, createdAt: row.created_at,
    reviewedAt: row.reviewed_at, cancelledAt: row.cancelled_at, reviewerName: row.reviewer?.full_name ?? null,
    approvalCount: row.approvals.length, requiredApprovalCount: getRequiredTimeOffApprovalCount(row.request_type), hasCurrentAdminApproved: row.approvals.some((approval) => approval.admin_user_id === membership.authenticatedUserId),
  });
  const pendingRequests = sortPendingRequests((pendingResult.data ?? []).map(mapRequest));
  const upcomingAbsences = sortUpcomingAbsences((upcomingResult.data ?? []).map(mapRequest).filter((request) => isUpcomingAbsence(request, today, upcomingEnd)));
  const recentDecisions = sortRecentDecisions((recentResult.data ?? []).map(mapRequest)).slice(0, 10);
  const members = membersResult.data ?? [];
  const policy = policyResult.data;
  if (!policy || !["carry_all", "capped", "none"].includes(policy.carry_rule) || !["employee", "calendar"].includes(policy.year_boundary)) throw new Error("Unable to load vacation policy.");
  const vacationPolicy: VacationPolicy = { annualDays: policy.annual_days, carryRule: policy.carry_rule === "capped" ? "capped" : policy.carry_rule === "none" ? "none" : "carry_all", carryCapDays: policy.carry_cap_days, yearBoundary: policy.year_boundary === "calendar" ? "calendar" : "employee" };
  const workdayGuide = workdayResult.data ? {
    startMinute: workdayResult.data.workday_guide_start_minute, endMinute: workdayResult.data.workday_guide_end_minute,
    fixedLunchStartMinute: workdayResult.data.fixed_lunch_start_minute, fixedLunchEndMinute: workdayResult.data.fixed_lunch_end_minute,
  } : DEFAULT_WORKDAY_GUIDE;
  return { studioId: membership.studio_id, workdayGuide, standardWorkdayMinutes: capacityResult.data?.daily_minutes ?? workdayResult.data?.standard_workday_minutes ?? 480, vacationPolicy, vacationVisibleToEmployees: membership.vacationVisibleToEmployees, leaderboardBonusConfig, today, upcomingEnd, pendingRequests, upcomingAbsences, recentDecisions, team: { activeMembers: members.filter((member) => member.is_active).length, administrators: members.filter((member) => member.is_active && member.system_role === "admin").length, inactiveMembers: members.filter((member) => !member.is_active).length } };
}
