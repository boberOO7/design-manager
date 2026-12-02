import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getKyivDateOnly } from "@/lib/validation/project";
import { workLogInputSchema } from "@/lib/work-log";
import { isValidTaskTimeBlocks, taskTimeBlocksSchema } from "@/lib/task-work-timeline";
import { defineDomainAction } from "./domain-tools";

const workLogRequest = z.strictObject({
  workDate: z.iso.date(),
  taskId: z.uuid(),
  correctionId: z.uuid().nullable().default(null),
  minutes: workLogInputSchema.shape.entries.element.shape.minutes,
  timeBlocks: taskTimeBlocksSchema.optional(),
});
const workLogResult = z.object({ id: z.uuid(), minutes: z.number(), workDate: z.iso.date() });
const entrySnapshotSchema = z.strictObject({
  id: z.uuid(),
  activity_kind: z.enum(["task", "review", "internal"]),
  task_id: z.uuid().nullable(),
  review_round_id: z.uuid().nullable(),
  correction_id: z.uuid().nullable(),
  internal_activity_type: z.enum(["team_walkthrough", "studio_work"]).nullable(),
  minutes: z.number().int().positive(),
  time_blocks: z.json(),
  updated_at: z.iso.datetime({ offset: true }),
});

export const saveWorkLogEntry = defineDomainAction({
  name: "save_work_log_entry",
  title: "Save manual task time to your Work Log",
  description: "Create or replace your saved manual task time and submit the day. Optionally include exact task time intervals. Timer-backed dates cannot use this action.",
  requestSchema: workLogRequest,
  endpoint: "POST /rest/v1/rpc/ai_integration_save_work_log_entry",
  async prepare({ workDate, taskId, correctionId, minutes, timeBlocks }, actor) {
    if (workDate > getKyivDateOnly()) throw new Error("Work time cannot be saved for a future date");
    if (timeBlocks !== undefined && !isValidTaskTimeBlocks(timeBlocks, workDate, minutes)) {
      throw new Error("Work intervals must fit the work date and saved minutes without overlapping");
    }
    const client = await createClient();
    let savedEntry = client.from("work_log_entries").select("id,minutes,updated_at")
      .eq("studio_id", actor.studioId).eq("user_id", actor.userId).eq("work_date", workDate)
      .eq("activity_kind", "task").eq("task_id", taskId);
    savedEntry = correctionId ? savedEntry.eq("correction_id", correctionId) : savedEntry.is("correction_id", null);
    const [day, entry, task, timer, correction] = await Promise.all([
      client.from("work_log_days").select("submitted_at").eq("studio_id", actor.studioId)
        .eq("user_id", actor.userId).eq("work_date", workDate).maybeSingle(),
      savedEntry.maybeSingle(),
      client.from("tasks").select("title,project:projects!tasks_project_id_fkey!inner(studio_id,name)")
        .eq("id", taskId).eq("project.studio_id", actor.studioId).maybeSingle(),
      client.from("review_timer_daily").select("round_id").eq("studio_id", actor.studioId)
        .eq("user_id", actor.userId).eq("work_date", workDate).gt("elapsed_us", 0).limit(1),
      correctionId ? client.from("task_corrections").select("id,description").eq("id", correctionId).eq("task_id", taskId).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);
    if (day.error || entry.error || task.error || timer.error || correction.error || timer.data?.length
      || (!task.data && !entry.data) || (correctionId && !correction.data && !entry.data)) {
      throw new Error("Manual Work Log time is unavailable for this date or task");
    }
    return {
      summary: "Save manual task time and submit the Work Log day",
      fields: [
        { label: "Date", value: workDate },
        { label: "Task", value: task.data?.title ?? "Task from your existing Work Log" },
        ...(task.data ? [{ label: "Project", value: task.data.project.name }] : []),
        ...(correctionId ? [{ label: "Correction", value: correction.data?.description || correctionId }] : []),
        { label: "Previously saved minutes", value: String(entry.data?.minutes ?? 0) },
        { label: "New minutes", value: String(minutes) },
        ...(timeBlocks === undefined ? [] : [{ label: "Work intervals", value: timeBlocks.map(({ startsAt, endsAt }) => startsAt + " – " + endsAt).join("\n") || "None" }]),
      ],
      snapshot: {
        submittedAt: day.data?.submitted_at ?? null,
        entryId: entry.data?.id ?? null,
        updatedAt: entry.data?.updated_at ?? null,
      },
    };
  },
  async execute() {
    const { data, error } = await (await createClient()).rpc("ai_integration_save_work_log_entry");
    if (error) return { status: "failed" };
    const result = workLogResult.safeParse(data);
    return result.success ? { status: "completed", result: result.data } : { status: "uncertain" };
  },
});

const removeWorkLogRequest = z.strictObject({
  workDate: z.iso.date(),
  entryId: z.uuid(),
});

const removeWorkLogSnapshot = z.strictObject({
  workDate: z.iso.date(),
  submittedAt: z.iso.datetime({ offset: true }).nullable(),
  entries: z.array(entrySnapshotSchema),
});

export const removeWorkLogEntry = defineDomainAction({
  name: "remove_work_log_entry",
  title: "Remove a manual task entry from your Work Log",
  description: "Remove one of your saved task entries and submit the updated Work Log day. Timer-backed dates cannot use this action.",
  requestSchema: removeWorkLogRequest,
  endpoint: "POST /rest/v1/rpc/remove_mcp_work_log_entry",
  async prepare({ workDate, entryId }, actor) {
    if (workDate > getKyivDateOnly()) throw new Error("Work time cannot be removed from a future date");
    const client = await createClient();
    const [day, entries, target, timers] = await Promise.all([
      client.from("work_log_days").select("submitted_at").eq("studio_id", actor.studioId)
        .eq("user_id", actor.userId).eq("work_date", workDate).maybeSingle(),
      client.from("work_log_entries")
        .select("id,activity_kind,task_id,review_round_id,correction_id,internal_activity_type,minutes,time_blocks,updated_at")
        .eq("studio_id", actor.studioId).eq("user_id", actor.userId).eq("work_date", workDate).order("id"),
      client.from("work_log_entries")
        .select("id,activity_kind,task_id,correction_id,minutes,time_blocks,updated_at,task:tasks!work_log_entries_task_id_fkey(title,project:projects!tasks_project_id_fkey(name))")
        .eq("id", entryId).eq("studio_id", actor.studioId).eq("user_id", actor.userId).eq("work_date", workDate).maybeSingle(),
      client.from("review_timer_daily").select("round_id").eq("studio_id", actor.studioId)
        .eq("user_id", actor.userId).eq("work_date", workDate).gt("elapsed_us", 0).limit(1),
    ]);
    if (day.error || entries.error || target.error || timers.error || timers.data?.length
      || !entries.data || !target.data || target.data.activity_kind !== "task") {
      throw new Error("Manual Work Log entry is unavailable for this date");
    }
    const snapshot = removeWorkLogSnapshot.parse({
      workDate,
      submittedAt: day.data?.submitted_at ?? null,
      entries: entries.data,
    });
    return {
      summary: "Remove a manual task entry and submit the Work Log day",
      fields: [
        { label: "Date", value: workDate },
        { label: "Task", value: target.data.task?.title ?? "Saved task entry" },
        ...(target.data.task?.project?.name ? [{ label: "Project", value: target.data.task.project.name }] : []),
        { label: "Saved minutes", value: String(target.data.minutes) },
        { label: "Work intervals", value: taskTimeBlocksSchema.parse(target.data.time_blocks).map(({ startsAt, endsAt }) => startsAt + " – " + endsAt).join("\n") || "None" },
      ],
      snapshot,
    };
  },
  async execute(_request, _actor, context) {
    if (!removeWorkLogSnapshot.safeParse(context.snapshot).success) return { status: "failed" };
    const { data, error } = await (await createClient()).rpc("remove_mcp_work_log_entry");
    if (error) return { status: "failed" };
    const result = z.object({ removed: z.uuid(), workDate: z.iso.date() }).safeParse(data);
    return result.success ? { status: "completed", result: result.data } : { status: "uncertain" };
  },
});
