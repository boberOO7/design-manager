import "server-only";

import { z } from "zod";
import { getTeamActivity } from "@/data/queries/team-activity";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { createClient } from "@/lib/supabase/server";
import { DEFAULT_WORKDAY_MINUTES } from "@/lib/time-off-compensation";
import { literalSearchPattern } from "./shared";

export const teamActivityInput = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  limit: z.number().int().min(1).max(50).default(25),
  offset: z.number().int().min(0).max(5000).default(0),
});
export const teamDirectoryInput = z.object({
  includeFormer: z.boolean().default(false),
  query: z.string().trim().min(1).max(120).optional(),
  jobTitle: z.string().trim().min(1).max(120).optional(),
  limit: z.number().int().min(1).max(50).default(25),
  offset: z.number().int().min(0).max(5000).default(0),
});
export const teamMemberDetailInput = z.object({ userId: z.string().uuid() });

export async function teamDirectory(input: z.input<typeof teamDirectoryInput> = {}) {
  const { includeFormer, query: name, jobTitle, limit, offset } = teamDirectoryInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return null;
  const { membership } = access;
  if (includeFormer && membership.system_role !== "admin") return null;
  const client = await createClient();
  let query = client.from("studio_members")
    .select("user_id,is_active,joined_at,system_role,profile:profiles!studio_members_user_id_fkey!inner(full_name,job_title,is_active)", { count: "exact" })
    .eq("studio_id", membership.studio_id);
  if (!includeFormer) query = query.eq("is_active", true).eq("profile.is_active", true);
  if (name) query = query.ilike("profile.full_name", literalSearchPattern(name));
  if (jobTitle) query = query.eq("profile.job_title", jobTitle);
  const result = await query.order("id").range(offset, offset + limit - 1);
  if (result.error || !result.data || result.count === null) throw new Error("Unable to load team directory.", { cause: result.error });
  const items = result.data.map((member) => ({
    id: member.user_id,
    name: member.profile.full_name,
    jobTitle: member.profile.job_title,
    role: member.system_role,
    active: member.is_active && member.profile.is_active,
    joinedAt: member.joined_at,
    href: `/team/${member.user_id}`,
  }));
  return { items, total: result.count, nextOffset: offset + limit < result.count ? offset + limit : null };
}

/** Public colleague identity fields only. Profile contact, location, and HR data stay private. */
export async function teamMemberDetail(input: z.input<typeof teamMemberDetailInput>) {
  const { userId } = teamMemberDetailInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return null;
  const client = await createClient();
  const result = await client.from("studio_members")
    .select("user_id,is_active,joined_at,system_role,profile:profiles!studio_members_user_id_fkey!inner(full_name,job_title,is_active)")
    .eq("studio_id", access.membership.studio_id).eq("user_id", userId).maybeSingle();
  if (result.error) throw new Error("Unable to load team member.", { cause: result.error });
  const person = result.data;
  if (!person || ((!person.is_active || !person.profile.is_active) && access.membership.system_role !== "admin")) return null;
  return {
    id: person.user_id,
    name: person.profile.full_name,
    jobTitle: person.profile.job_title,
    role: person.system_role,
    active: person.is_active && person.profile.is_active,
    joinedAt: person.joined_at,
    href: `/team/${person.user_id}`,
  };
}

/** Summarize the canonical Team Activity calendar without exposing absence details. */
export async function teamActivity(input: z.input<typeof teamActivityInput>) {
  const { month, limit, offset } = teamActivityInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO" || access.membership.system_role !== "admin") return null;
  const report = await getTeamActivity(month, undefined, {
    workdayMinutes: DEFAULT_WORKDAY_MINUTES,
    excludeInterviews: true,
  });
  if (!report) return null;
  const people = report.people.map((person) => ({
    id: person.id,
    name: person.name,
    active: person.active,
    recordedDays: person.days.filter((day) => day.recorded).length,
    recordedMinutes: person.days.reduce((total, day) => total + day.minutes, 0),
    daysWithRunningTasks: person.days.filter((day) => day.runningTasks.length > 0).length,
    daysWithApprovedAbsence: person.days.filter((day) => day.absences.length > 0).length,
  }));
  return {
    month: report.month,
    people: people.slice(offset, offset + limit),
    total: people.length,
    nextOffset: offset + limit < people.length ? offset + limit : null,
    dataSource: "Canonical Team Activity. Recorded minutes include saved Work Log and eligible Calendar time.",
    dataGaps: ["Daily entries, task details, absence types, and private notes are omitted from this summary."],
  };
}
