import { z } from "zod";
import { taskBlocksMinutes, taskTimeBlocksSchema, type TaskTimeBlock } from "@/lib/task-work-timeline";
import { dailyRowSchema, workLogRowKey, type dailyWorkLogSchema, type WorkLogRow } from "@/lib/work-log";

type WorkLogDay = z.infer<typeof dailyWorkLogSchema>;
type WorkLogView = "list" | "timeline";

const draftSchema = z.object({
  view: z.enum(["list", "timeline"]),
  rows: z.array(dailyRowSchema),
  removed: z.array(z.string()),
  lunchBreaks: taskTimeBlocksSchema.optional(),
  timerSnapshot: z.record(z.uuid(), z.number().int().nonnegative()),
});

const prefix = "studioflow:work-log:draft:v1";
const scopeKey = (scope: string) => `${prefix}:${scope}`;
const dayKey = (scope: string, date: string) => `${scopeKey(scope)}:${date}`;

export function buildWorkLogDraft(day: WorkLogDay, rows: WorkLogRow[], lunchBreaks: TaskTimeBlock[], view: WorkLogView) {
  const base = new Map(day.rows.map(row => [workLogRowKey(row), row]));
  const currentKeys = new Set(rows.map(workLogRowKey));
  const changes = rows.filter(row => {
    const previous = base.get(workLogRowKey(row));
    return row.minutes !== previous?.minutes || JSON.stringify(row.time_blocks ?? []) !== JSON.stringify(previous.time_blocks ?? []);
  });
  const removed = [...base.keys()].filter(key => !currentKeys.has(key));
  const lunchChanged = JSON.stringify(lunchBreaks) !== JSON.stringify(day.lunchBreaks);
  if (!changes.length && !removed.length && !lunchChanged) return null;
  return { view, rows: changes, removed, lunchBreaks: lunchChanged ? lunchBreaks : undefined, timerSnapshot: day.timerSnapshot };
}

export function restoreWorkLogDraft(day: WorkLogDay, draft: z.infer<typeof draftSchema>) {
  const rows = new Map(day.rows.map(row => [workLogRowKey(row), row]));
  const elapsed = (round: string | null) => round
    ? Math.max(0, (day.timerSnapshot[round] ?? 0) - (draft.timerSnapshot[round] ?? 0)) : 0;

  for (const key of draft.removed) {
    const row = rows.get(key);
    const minutes = row ? elapsed(row.review_round_id) : 0;
    if (row && minutes > 0) rows.set(key, { ...row, time_blocks: [], minutes });
    else rows.delete(key);
  }
  for (const row of draft.rows) {
    if (row.activity_kind === "internal" && !day.canLogInternalWork) continue;
    const key = workLogRowKey(row);
    const minutes = Math.max(taskBlocksMinutes(row.time_blocks), row.minutes + elapsed(row.review_round_id));
    rows.set(key, { ...(rows.get(key) ?? row), minutes, time_blocks: row.time_blocks });
  }
  return { view: draft.view, rows: [...rows.values()], lunchBreaks: draft.lunchBreaks ?? day.lunchBreaks };
}

export function readWorkLogDraft(storage: Storage, scope: string, date: string) {
  const raw = storage.getItem(dayKey(scope, date));
  if (raw === null) return null;
  try {
    const result = draftSchema.safeParse(JSON.parse(raw));
    return result.success ? { draft: result.data, raw } : null;
  } catch {
    return null;
  }
}

export function readLastWorkLogDraftDate(storage: Storage, scope: string) {
  const date = z.iso.date().safeParse(storage.getItem(scopeKey(scope)));
  return date.success && readWorkLogDraft(storage, scope, date.data) ? date.data : null;
}

export function writeWorkLogDraft(storage: Storage, scope: string, date: string, draft: z.infer<typeof draftSchema>) {
  const raw = JSON.stringify(draft);
  storage.setItem(dayKey(scope, date), raw);
  storage.setItem(scopeKey(scope), date);
  return raw;
}

export function clearWorkLogDraft(storage: Storage, scope: string, date: string, raw: string) {
  const key = dayKey(scope, date);
  if (storage.getItem(key) !== raw) return;
  storage.removeItem(key);
  if (storage.getItem(scopeKey(scope)) === date) storage.removeItem(scopeKey(scope));
}
