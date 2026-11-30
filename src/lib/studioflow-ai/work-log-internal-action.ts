import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getKyivDateOnly } from "@/lib/validation/project";
import { INTERNAL_WORK_TYPES } from "@/lib/work-log";
import { defineDomainAction, type DomainAction, type DomainActor } from "./domain-tools";

const requestSchema = z.strictObject({
  workDate: z.iso.date(),
  activityType: z.enum(INTERNAL_WORK_TYPES),
  minutes: z.number().int().positive().max(2_147_483_647),
});

const entrySnapshotSchema = z.strictObject({
  id: z.uuid(),
  activity_kind: z.enum(["task", "review", "internal"]),
  task_id: z.uuid().nullable(),
  review_round_id: z.uuid().nullable(),
  correction_id: z.uuid().nullable(),
  internal_activity_type: z.enum(INTERNAL_WORK_TYPES).nullable(),
  minutes: z.number().int().positive(),
  time_blocks: z.json(),
  updated_at: z.iso.datetime({ offset: true }),
});

const snapshotSchema = z.strictObject({
  workDate: z.iso.date(),
  activityType: z.enum(INTERNAL_WORK_TYPES),
  minutes: z.number().int().positive(),
  submittedAt: z.iso.datetime({ offset: true }).nullable(),
  entries: z.array(entrySnapshotSchema),
});

async function prepare(request: z.infer<typeof requestSchema>, actor: DomainActor) {
  if (!actor.isAdmin) throw new Error("Only studio administrators can log internal work");
  if (request.workDate > getKyivDateOnly()) throw new Error("Work time cannot be saved for a future date");

  const client = await createClient();
  const [day, entries, timerRows, activeSessions] = await Promise.all([
    client.from("work_log_days").select("submitted_at").eq("studio_id", actor.studioId)
      .eq("user_id", actor.userId).eq("work_date", request.workDate).maybeSingle(),
    client.from("work_log_entries")
      .select("id,activity_kind,task_id,review_round_id,correction_id,internal_activity_type,minutes,time_blocks,updated_at")
      .eq("studio_id", actor.studioId).eq("user_id", actor.userId).eq("work_date", request.workDate).order("id"),
    client.from("review_timer_daily").select("elapsed_us,minutes").eq("studio_id", actor.studioId)
      .eq("user_id", actor.userId).eq("work_date", request.workDate),
    client.from("review_timer_sessions").select("id").eq("user_id", actor.userId)
      .eq("state", "active").limit(1),
  ]);
  if (day.error || entries.error || timerRows.error || activeSessions.error
    || timerRows.data?.some((row) => row.elapsed_us > 0 || row.minutes > 0)
    || activeSessions.data?.length || !entries.data) {
    throw new Error("This date is unavailable while review time is tracked");
  }

  const savedEntry = entries.data.find((entry) => entry.activity_kind === "internal" && entry.internal_activity_type === request.activityType);
  const otherEntries = entries.data.filter((entry) => entry.id !== savedEntry?.id);
  return {
    summary: `Save ${request.activityType.replaceAll("_", " ")} time for ${request.workDate}`,
    fields: [
      { label: "Date", value: request.workDate },
      { label: "Internal activity", value: request.activityType.replaceAll("_", " ") },
      { label: "Previously saved minutes", value: String(savedEntry?.minutes ?? 0) },
      { label: "New minutes", value: String(request.minutes) },
      { label: "Other saved entries kept", value: String(otherEntries.length) },
      { label: "Day submission", value: "Save and submit this Work Log day" },
    ],
    snapshot: {
      workDate: request.workDate,
      activityType: request.activityType,
      minutes: request.minutes,
      submittedAt: day.data?.submitted_at ?? null,
      entries: entries.data.map((entry) => ({
        id: entry.id,
        activity_kind: entry.activity_kind,
        task_id: entry.task_id,
        review_round_id: entry.review_round_id,
        correction_id: entry.correction_id,
        internal_activity_type: entry.internal_activity_type,
        minutes: entry.minutes,
        time_blocks: z.json().parse(entry.time_blocks),
        updated_at: entry.updated_at,
      })),
    },
  };
}

const saveInternalWorkLogEntry = defineDomainAction({
  name: "save_internal_work_log_entry",
  title: "Save an internal Work Log activity",
  adminOnly: true,
  requestSchema,
  endpoint: "POST /rest/v1/rpc/save_mcp_internal_work_log_entry",
  prepare,
  async execute(request, actor, context) {
    if (!actor.isAdmin || !snapshotSchema.safeParse(context.snapshot).success) return { status: "failed" };
    const client = await createClient();
    const { data, error } = await client.rpc("save_mcp_internal_work_log_entry");
    const savedId = z.uuid().safeParse(data);
    return error || !savedId.success
      ? { status: "failed" }
      : { status: "completed", result: { id: savedId.data, workDate: request.workDate, activityType: request.activityType, minutes: request.minutes } };
  },
});

export const internalWorkLogActions: DomainAction[] = [saveInternalWorkLogEntry];
