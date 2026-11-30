import "server-only";

import { z } from "zod";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { addCalendarDays, zonedWallTimeToIso } from "@/lib/calendar";
import { getKyivPeriodBounds, projectProductivityLeaderboard, selectLeaderboardAttributions, type ProductivityContributionAttribution, type ProductivityLeaderboardMember } from "@/lib/productivity";
import { createClient } from "@/lib/supabase/server";
import { PROFESSIONAL_ROLES } from "@/lib/validation/employee-invitation";
import { buildStatistics, statisticsRange } from "@/lib/statistics";
import { getKyivDateOnly } from "@/lib/validation/project";
import { readStatisticsPages } from "@/data/queries/statistics";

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
