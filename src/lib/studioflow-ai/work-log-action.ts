import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getKyivDateOnly } from "@/lib/validation/project";
import { workLogInputSchema } from "@/lib/work-log";
import { defineDomainAction } from "./domain-tools";

const workLogRequest = z.strictObject({
  workDate: z.iso.date(),
  taskId: z.uuid(),
  correctionId: z.uuid().nullable().default(null),
  minutes: workLogInputSchema.shape.entries.element.shape.minutes,
});
const workLogResult = z.object({ id: z.uuid(), minutes: z.number(), workDate: z.iso.date() });

export const saveWorkLogEntry = defineDomainAction({
  name: "save_work_log_entry",
  title: "Save manual task time to your Work Log",
  description: "Create or replace your saved manual task minutes and submit the day. Timer-backed dates cannot use this action.",
  requestSchema: workLogRequest,
  endpoint: "POST /rest/v1/rpc/ai_integration_save_work_log_entry",
  async prepare({ workDate, taskId, correctionId, minutes }, actor) {
    if (workDate > getKyivDateOnly()) throw new Error("Work time cannot be saved for a future date");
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
