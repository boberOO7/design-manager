import "server-only";

import { z } from "zod";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { addCalendarDays, zonedWallTimeToIso } from "@/lib/calendar";
import { getKyivPeriodBounds, projectProductivityLeaderboard, selectLeaderboardAttributions, type ProductivityContributionAttribution, type ProductivityLeaderboardMember } from "@/lib/productivity";
import { createClient } from "@/lib/supabase/server";
import { PROFESSIONAL_ROLES } from "@/lib/validation/employee-invitation";
import { buildStatistics, statisticsRange } from "@/lib/statistics";
import { getKyivDateOnly } from "@/lib/validation/project";
import { buildCalendarStatistics, calendarStatisticsAssignments } from "@/lib/statistics-calendar";
import { buildWorkStatistics, type ReviewStatisticsRound, type ReviewStatisticsSession } from "@/lib/work-log";
import { readStatisticsPages } from "@/data/queries/statistics";
import { suppressExcludedCalendarOverrides } from "@/data/queries/work-calendar-overrides";
import { readText } from "./shared";

export const productivityAnalysisInput = z.object({
  start: z.string().date(),
  end: z.string().date(),
  groupBy: z.enum(["employee", "project", "task"]).default("employee"),
  projectId: z.string().uuid().optional(),
  userId: z.string().uuid().optional(),
  limit: z.number().int().min(1).max(50).default(25),
  offset: z.number().int().min(0).max(5000).default(0),
}).refine(({ start, end }) => start <= end, {
  message: "End date must be on or after start date.",
  path: ["end"],
});

export const productivityComparisonInput = z.object({
  period: z.enum(["month", "quarter", "year"]).default("month"),
  userId: z.uuid().optional(),
  limit: z.number().int().min(1).max(50).default(25),
  offset: z.number().int().min(0).max(5000).default(0),
});

export const productionStatisticsInput = z.object({
  period: z.enum(["3", "6", "12", "year"]).default("12"),
  limit: z.number().int().min(1).max(50).default(25),
  offset: z.number().int().min(0).max(5000).default(0),
});

export const calendarStatisticsInput = productionStatisticsInput.extend({
  limit: z.number().int().min(1).max(25).default(15),
});
export const workStatisticsInput = productionStatisticsInput;

const pageReportRows = <T,>(rows: T[], limit: number, offset: number) => ({
  items: rows.slice(offset, offset + limit), total: rows.length,
  nextOffset: offset + limit < rows.length ? offset + limit : null,
});

/** Calendar duration report, excluding recruiting interviews and HR makeup events. */
export async function calendarStatistics(input: z.input<typeof calendarStatisticsInput> = {}) {
  const { period, limit, offset } = calendarStatisticsInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO" || access.membership.system_role !== "admin") return null;
  const client = await createClient();
  const today = getKyivDateOnly();
  const range = statisticsRange(period, today, null);
  const [events, projects, members, invites, participants] = await Promise.all([
    readStatisticsPages((pageOffset) => client.from("calendar_events")
      .select("id,event_type,starts_at,ends_at,all_day,project_id,organizer_id,assignee_id,cancelled_at,recurrence_rule,series_id,occurrence_start,compensates_time_off_request_id")
      .eq("studio_id", access.membership.studio_id).neq("event_type", "interview").neq("event_type", "work_makeup").is("recruiting_cycle_id", null)
      .order("id").range(pageOffset, pageOffset + 999)),
    readStatisticsPages((pageOffset) => client.from("projects").select("id,name")
      .eq("studio_id", access.membership.studio_id).order("id").range(pageOffset, pageOffset + 999)),
    readStatisticsPages((pageOffset) => client.from("studio_members")
      .select("user_id,is_active,profile:profiles!studio_members_user_id_fkey(id,full_name,is_active)")
      .eq("studio_id", access.membership.studio_id).order("id").range(pageOffset, pageOffset + 999)),
    readStatisticsPages((pageOffset) => client.from("calendar_event_invites")
      .select("event_id,user_id,status,event:calendar_events!inner(studio_id,event_type)")
      .eq("event.studio_id", access.membership.studio_id).neq("event.event_type", "interview").neq("event.event_type", "work_makeup").is("event.recruiting_cycle_id", null)
      .order("id").range(pageOffset, pageOffset + 999)),
    readStatisticsPages((pageOffset) => client.from("calendar_event_participants")
      .select("event_id,user_id,event:calendar_events!inner(studio_id,event_type)")
      .eq("event.studio_id", access.membership.studio_id).neq("event.event_type", "interview").neq("event.event_type", "work_makeup").is("event.recruiting_cycle_id", null)
      .order("event_id").order("user_id").range(pageOffset, pageOffset + 999)),
  ]);
  const materializationRows = await suppressExcludedCalendarOverrides(client, access.membership.studio_id, events);
  const report = buildCalendarStatistics(materializationRows, projects, range, new Date().toISOString(), {
    members: members.map((row) => ({ id: row.user_id, name: row.profile?.full_name ?? "", active: row.is_active && !!row.profile?.is_active })),
    assignments: calendarStatisticsAssignments(events, invites, participants),
  });
  const categories = report.categories.filter((category) => category.eventType !== "interview");
  const months = report.months.map((month) => ({ ...month, types: month.types.filter((item) => item.eventType !== "interview") }));
  const people = report.people.map((person) => ({ ...person, name: readText(person.name, 120), href: `/team/${person.id}`,
    categories: person.categories.filter((category) => category.eventType !== "interview") }));
  const projectRows = report.projects.map((project) => ({ ...project, name: readText(project.name, 160), href: `/projects/${project.id}` }));
  return {
    period, ...range, totals: report.totals, categories, months,
    projectLinked: report.projectLinked, unlinked: report.unlinked, projectAverages: report.projectAverages,
    people: pageReportRows(people, limit, offset), projects: pageReportRows(projectRows, limit, offset),
    ongoingCount: report.ongoingCount, plannedCount: report.plannedCount,
    unknownTimingCount: report.unknownTimingCount, unassignedCount: report.unassignedCount,
    dataSource: "Canonical Statistics calendar duration aggregates by event type, project, and scheduled participant.",
    dataGaps: ["Recruiting interviews and attendance makeup events are excluded; event titles, locations, candidates, and absence details are not returned."],
  };
}

/** Saved Work Log and completed review measures, using the canonical Statistics builder. */
export async function workStatistics(input: z.input<typeof workStatisticsInput> = {}) {
  const { period, limit, offset } = workStatisticsInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO" || access.membership.system_role !== "admin") return null;
  const client = await createClient();
  const today = getKyivDateOnly();
  const range = statisticsRange(period, today, null);
  const studioId = access.membership.studio_id;
  const [entries, rounds, sessions, members, projects] = await Promise.all([
    readStatisticsPages((pageOffset) => client.from("work_log_entries")
      .select("id,user_id,work_date,activity_kind,internal_activity_type,task_id,review_round_id,minutes,task:tasks!work_log_entries_task_id_fkey(project_id)")
      .eq("studio_id", studioId).gte("work_date", range.from).lte("work_date", range.through)
      .order("id").range(pageOffset, pageOffset + 999)),
    readStatisticsPages((pageOffset) => client.from("task_review_rounds")
      .select("id,reviewer_id,completed_at,result,reviewers:task_review_round_reviewers(reviewer_id,approved_at),project:projects!inner(studio_id)")
      .eq("project.studio_id", studioId).order("id").range(pageOffset, pageOffset + 999)
      .overrideTypes<ReviewStatisticsRound[], { merge: false }>()),
    readStatisticsPages((pageOffset) => client.from("review_timer_sessions")
      .select("id,work_session_id,user_id,state,elapsed_us,members:review_timer_members(round_id,finished_at)")
      .eq("studio_id", studioId).order("id").range(pageOffset, pageOffset + 999)
      .overrideTypes<ReviewStatisticsSession[], { merge: false }>()),
    readStatisticsPages((pageOffset) => client.from("studio_members")
      .select("user_id,is_active,profile:profiles!studio_members_user_id_fkey(id,full_name,is_active)")
      .eq("studio_id", studioId).order("id").range(pageOffset, pageOffset + 999)),
    readStatisticsPages((pageOffset) => client.from("projects").select("id,name")
      .eq("studio_id", studioId).order("id").range(pageOffset, pageOffset + 999)),
  ]);
  const report = buildWorkStatistics(entries.map((entry) => ({ ...entry, project_id: entry.task?.project_id ?? null })), rounds,
    members.map((row) => ({ id: row.user_id, name: row.profile?.full_name ?? "", active: row.is_active && !!row.profile?.is_active })), range, projects, sessions);
  const employees = report.employees.map((person) => ({ ...person, name: readText(person.name, 120), href: `/team/${person.id}` }));
  const projectRows = report.projects.map((project) => ({ ...project, name: readText(project.name, 160), href: project.id ? `/projects/${project.id}` : null }));
  return {
    period, ...range, totals: report.totals, months: report.months,
    employees: pageReportRows(employees, limit, offset), projects: pageReportRows(projectRows, limit, offset),
    dataSource: "Canonical Statistics work aggregates from saved Work Log entries, completed review credits, and fully completed review timer sessions.",
    dataGaps: ["Calendar-derived time and task-level time breakdowns are excluded. Review-session counts are not added to Work Log minutes."],
  };
}

async function loadProjectRows(client: Awaited<ReturnType<typeof createClient>>, studioId: string) {
  const rows: Array<{ id: string; name: string; status: string; archived_at: string | null; started_at: string | null; completed_at: string | null; include_in_productivity: boolean; total_area_m2: number }> = [];
  for (let offset = 0; ; offset += 1000) {
    const result = await client.from("projects")
      .select("id,name,status,archived_at,started_at,completed_at,include_in_productivity,total_area_m2")
      .eq("studio_id", studioId).eq("include_in_productivity", true)
      .order("id").range(offset, offset + 999);
    if (result.error || !result.data) throw new Error("Unable to load production statistics.", { cause: result.error });
    rows.push(...result.data);
    if (result.data.length < 1000) return rows;
  }
}

/** Compact role-gated production overview using the same canonical builder as Statistics. */
export async function productionStatistics(input: z.input<typeof productionStatisticsInput> = {}) {
  const { period, limit, offset } = productionStatisticsInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO" || access.membership.system_role !== "admin") return null;
  const client = await createClient();
  const today = getKyivDateOnly();
  const range = statisticsRange(period, today, null);
  const [projects, tasks, attributions] = await Promise.all([
    loadProjectRows(client, access.membership.studio_id),
    // The canonical report distinguishes an unobserved month from a known zero.
    // Older task dates also validate retained attribution snapshots.
    readStatisticsPages((pageOffset) => client.from("tasks")
      .select("id,project_id,completed_at,project:projects!inner(studio_id)")
      .eq("project.studio_id", access.membership.studio_id).eq("status", "completed")
      .order("id").range(pageOffset, pageOffset + 999)),
    loadAttributions(client, access.membership.studio_id),
  ]);
  const report = buildStatistics({ projects, tasks, activities: [], attributions }, period, today, range.from);
  const projectPage = <T,>(items: T[]) => ({
    items: items.slice(offset, offset + limit),
    total: items.length,
    nextOffset: offset + limit < items.length ? offset + limit : null,
  });
  return {
    period,
    from: report.from,
    through: report.through,
    totals: report.totals,
    coverage: report.coverage,
    months: report.months,
    durations: projectPage(report.durations),
    ongoing: projectPage(report.ongoing),
    population: "Projects marked for productivity, following the Statistics production overview. Inactive projects remain included when their completion is in the selected period.",
    dataSource: "StudioFlow Statistics production overview, built from project lifecycle fields, completed task dates, and canonical non-voided productivity attributions.",
    dataGaps: ["CRM, finance, attendance, calendar, and uncredited task activity are excluded. Project activity-log transitions are not needed by the current production overview builder."],
  };
}

async function loadAttributions(
  client: Awaited<ReturnType<typeof createClient>>,
  studioId: string,
  bounds?: { start: string; end: string },
  userId?: string,
  projectId?: string,
) {
  const loadPage = (offset: number) => {
    let query = client.from("productivity_attributions")
      .select("id,project_id,task_id,contributor_id,contributor_name,contributor_job_title,credited_area_m2,source_type,task_stage,completed_at")
      .eq("studio_id", studioId).is("voided_at", null);
    if (bounds) query = query.gte("completed_at", bounds.start).lt("completed_at", bounds.end);
    if (userId) query = query.eq("contributor_id", userId);
    if (projectId) query = query.eq("project_id", projectId);
    return query.order("completed_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + 999)
      .overrideTypes<ProductivityContributionAttribution[], { merge: false }>();
  };
  const rawAttributions = await readStatisticsPages(loadPage);
  const projectIds = [...new Set(rawAttributions.map((row) => row.project_id))];
  const excluded = new Set<string>();
  for (let offset = 0; offset < projectIds.length; offset += 100) {
    const projects = await client.from("projects").select("id,include_in_productivity")
      .eq("studio_id", studioId).in("id", projectIds.slice(offset, offset + 100));
    if (projects.error || !projects.data) throw new Error("Unable to load productivity analysis.", { cause: projects.error });
    for (const project of projects.data) if (!project.include_in_productivity) excluded.add(project.id);
  }
  return selectLeaderboardAttributions(rawAttributions, excluded);
}

async function loadEligibleMembers(
  client: Awaited<ReturnType<typeof createClient>>,
  studioId: string,
  userId?: string,
): Promise<ProductivityLeaderboardMember[]> {
  let query = client.from("studio_members")
    .select("profile:profiles!studio_members_user_id_fkey!inner(id,full_name,job_title,avatar_url,is_active)")
    .eq("studio_id", studioId).eq("is_active", true).eq("profile.is_active", true)
    .in("profile.job_title", PROFESSIONAL_ROLES);
  if (userId) query = query.eq("profile.id", userId);
  const result = await query.overrideTypes<Array<{ profile: { id: string; full_name: string; job_title: string; avatar_url: string | null; is_active: boolean } }>, { merge: false }>();
  if (result.error || !result.data) throw new Error("Unable to load active team members.", { cause: result.error });
  return result.data.map(({ profile }) => ({
    user_id: profile.id,
    full_name: profile.full_name,
    job_title: profile.job_title,
    avatar_url: profile.avatar_url,
  }));
}

/** Group canonical administrator-visible productivity credits for a date range. */
export async function productivityAnalysis(input: z.input<typeof productivityAnalysisInput>) {
  const { start, end, groupBy, projectId, userId, limit, offset } = productivityAnalysisInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO" || access.membership.system_role !== "admin") return null;
  const client = await createClient();
  const bounds = {
    start: zonedWallTimeToIso(`${start}T00:00`),
    end: zonedWallTimeToIso(`${addCalendarDays(end, 1)}T00:00`),
  };
  const attributions = await loadAttributions(client, access.membership.studio_id, bounds, userId, projectId);
  const filtered = attributions;
  const eligibleMembers = groupBy === "employee" ? await loadEligibleMembers(client, access.membership.studio_id, userId) : undefined;
  const items = groupBy === "employee"
    ? projectProductivityLeaderboard(filtered, eligibleMembers).map((row) => ({
      id: row.user_id,
      name: row.full_name,
      creditedAreaM2: row.completed_area_m2,
      completedTasks: row.completed_tasks,
    }))
    : (() => {
      const grouped = new Map<string, { id: string; creditedAreaM2: number; completedTasks: number }>();
      for (const row of filtered) {
        const id = groupBy === "project" ? row.project_id : row.task_id ?? `project:${row.project_id}`;
        const current = grouped.get(id) ?? { id, creditedAreaM2: 0, completedTasks: 0 };
        current.creditedAreaM2 += Number(row.credited_area_m2);
        if (row.source_type === "task") current.completedTasks += 1;
        grouped.set(id, current);
      }
      return [...grouped.values()].sort((left, right) => right.creditedAreaM2 - left.creditedAreaM2
        || right.completedTasks - left.completedTasks || left.id.localeCompare(right.id));
    })();
  return {
    start,
    end,
    groupBy,
    filters: { projectId: projectId ?? null, userId: userId ?? null },
    items: items.slice(offset, offset + limit),
    total: items.length,
    nextOffset: offset + limit < items.length ? offset + limit : null,
    dataSource: "Canonical, non-voided productivity attributions. This reports credited area and completed task credits only.",
    dataGaps: ["CRM, attendance, payroll, work duration, and uncredited task history are excluded."],
  };
}

/** Compare current and previous leaderboard periods using StudioFlow's period boundaries. */
export async function productivityComparison(input: z.input<typeof productivityComparisonInput> = {}) {
  const { period, userId, limit, offset } = productivityComparisonInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO" || access.membership.system_role !== "admin") return null;
  const client = await createClient();
  const referenceTime = new Date();
  const currentBounds = getKyivPeriodBounds(period, referenceTime, 0);
  const previousBounds = getKyivPeriodBounds(period, referenceTime, -1);
  const members = await loadEligibleMembers(client, access.membership.studio_id, userId);
  const [currentAttributions, previousAttributions] = await Promise.all([
    loadAttributions(client, access.membership.studio_id, currentBounds, userId),
    loadAttributions(client, access.membership.studio_id, previousBounds, userId),
  ]);
  const current = projectProductivityLeaderboard(currentAttributions, members);
  const previous = projectProductivityLeaderboard(previousAttributions, members);
  const previousByUserId = new Map(previous.map((row) => [row.user_id, row]));
  const items = current.map((row) => {
    const prior = previousByUserId.get(row.user_id);
    return {
      userId: row.user_id,
      name: row.full_name,
      current: { creditedAreaM2: row.completed_area_m2, completedTasks: row.completed_tasks },
      previous: { creditedAreaM2: prior?.completed_area_m2 ?? 0, completedTasks: prior?.completed_tasks ?? 0 },
      change: {
        creditedAreaM2: row.completed_area_m2 - (prior?.completed_area_m2 ?? 0),
        completedTasks: row.completed_tasks - (prior?.completed_tasks ?? 0),
      },
    };
  });
  return {
    period,
    currentBounds,
    previousBounds,
    population: "Active professional team members, matching the StudioFlow leaderboard. Inactive and non-professional members are omitted; eligible members with no credits appear as zero.",
    items: items.slice(offset, offset + limit),
    total: items.length,
    nextOffset: offset + limit < items.length ? offset + limit : null,
    dataSource: "Canonical, non-voided productivity attributions and the existing Europe/Kyiv leaderboard period boundaries.",
  };
}
