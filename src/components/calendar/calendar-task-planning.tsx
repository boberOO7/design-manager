"use client";

import { useEffect, useId, useRef, useState, type DragEvent } from "react";
import { CalendarClock, Clock3, GripVertical, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Select, SelectItem } from "@/components/ui/select";
import { TimePicker } from "@/components/ui/time-picker";
import { addCalendarDays, instantToWallInput, zonedWallTimeToIso } from "@/lib/calendar";
import { taskBlockFromWallTime, taskBlockMinutes, type TaskTimeBlock } from "@/lib/task-work-timeline";
import type { CalendarItem } from "@/types/calendar";

const taskSchema = z.object({ id: z.uuid(), projectId: z.uuid(), title: z.string(), projectName: z.string() });
const choicesSchema = z.object({ tasks: z.array(taskSchema) });
type PlanTask = z.infer<typeof taskSchema>;
type PlanSlot = Extract<CalendarItem, { source: "task_plan_slot" }>;
export type PlanSelection = { task: PlanTask; slot?: never } | { task?: never; slot: PlanSlot };
export type PlanDraft = PlanSelection & { date: string; start: string; end: string };

export function CalendarWorkToolbar({ planned, actual, canLog, onLog, onPlan, onDrag, onDragEnd }: {
  planned: string; actual: string; canLog: boolean; onLog: () => void;
  onPlan: (task: PlanTask) => void;
  onDrag: (event: DragEvent<HTMLElement>, plan: PlanSelection) => void;
  onDragEnd: () => void;
}) {
  const t = useTranslations("Calendar");
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const pickerId = useId();
  return <div className="shrink-0 border-b border-[var(--ui-border-subtle)]">
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-1.5 sm:px-4">
      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums">
        <div className="flex items-center gap-1.5 text-[var(--ui-info-text)]">
          <span aria-hidden="true" className="size-2.5 rounded-sm border border-dashed border-current" /><dt>{t("plannedWork")}</dt><dd className="font-semibold">{planned}</dd>
        </div>
        <div className="flex items-center gap-1.5 text-[var(--ui-success-text)]">
          <span aria-hidden="true" className="size-2.5 rounded-sm bg-current" /><dt>{t("actualWork")}</dt><dd className="font-semibold">{actual}</dd>
        </div>
      </dl>
      <div className="flex flex-wrap items-center gap-1">
        <Button type="button" size="sm" variant="ghost" className="min-h-11 gap-1.5 sm:min-h-0" aria-label={t("planTask")} aria-controls={pickerId} aria-expanded={open} onClick={() => { setLoaded(true); setOpen(value => !value); }}>
          <CalendarClock aria-hidden className="size-4" /><span className="sm:hidden">{t("planTaskShort")}</span><span className="hidden sm:inline">{t("planTask")}</span>
        </Button>
        {canLog ? <Button type="button" size="sm" variant="outline" className="min-h-11 gap-1.5 sm:min-h-0" onClick={onLog}>
          <Clock3 aria-hidden className="size-4" />{t("recordTime")}
        </Button> : null}
      </div>
    </div>
    <div id={pickerId} inert={!open} aria-hidden={!open} className={`grid transition-[grid-template-rows] duration-200 motion-reduce:transition-none ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
      <div className="min-h-0 overflow-hidden">
        {loaded ? <TaskPlanPicker onPlan={onPlan} onDrag={onDrag} onDragEnd={onDragEnd} onClose={() => setOpen(false)} /> : null}
      </div>
    </div>
  </div>;
}

function TaskPlanPicker({ onPlan, onDrag, onDragEnd, onClose }: Pick<Parameters<typeof CalendarWorkToolbar>[0], "onPlan" | "onDrag" | "onDragEnd"> & { onClose: () => void }) {
  const t = useTranslations("Calendar");
  const [tasks, setTasks] = useState<PlanTask[]>([]);
  const [selected, setSelected] = useState("");
  const [status, setStatus] = useState<"loading" | "loaded" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const task = tasks.find(item => item.id === selected);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/calendar/task-plans", { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("Unable to load tasks");
      const data = choicesSchema.parse(await response.json());
      if (!controller.signal.aborted) { setTasks(data.tasks); setStatus("loaded"); }
    }).catch(() => { if (!controller.signal.aborted) setStatus("failed"); });
    return () => controller.abort();
  }, [attempt]);

  return <div className="flex flex-wrap items-center gap-2 border-t border-[var(--ui-border-subtle)] bg-[var(--ui-surface-subtle)] px-3 py-2 sm:px-4">
    {status === "failed" ? <p className="flex-1 text-sm text-[var(--ui-danger-text)]" role="alert">{t("taskChoicesFailed")}
      <Button type="button" size="sm" variant="ghost" onClick={() => { setStatus("loading"); setAttempt(value => value + 1); }}>{t("retryPlanning")}</Button>
    </p> : <div className="min-w-[12rem] flex-1 sm:max-w-sm">
      <Select size="compact" aria-label={t("selectPlanTask")} value={selected} onValueChange={setSelected}
        placeholder={t(status === "loading" ? "loadingPlanTasks" : tasks.length ? "selectPlanTask" : "noPlanTasks")}
        searchPlaceholder={t("searchPlanTasks")} searchEmptyMessage={t("noPlanTasks")} disabled={status === "loading" || !tasks.length}>
        {tasks.map(item => <SelectItem key={item.id} value={item.id}>{item.title} · {item.projectName}</SelectItem>)}
      </Select>
    </div>}
    {task ? <>
      <div draggable onDragStart={event => onDrag(event, { task })} onDragEnd={onDragEnd}
        className="hidden h-9 cursor-grab items-center gap-1.5 rounded-md border border-dashed border-[var(--ui-info-border)] px-2 text-xs font-medium text-[var(--ui-info-text)] active:cursor-grabbing [@media(hover:hover)_and_(pointer:fine)]:inline-flex">
        <GripVertical aria-hidden className="size-4" />{t("dragTaskToSlot")}
      </div>
      <Button type="button" size="compact" variant="outline" onClick={() => onPlan(task)}>{t("choosePlanTime")}</Button>
    </> : null}
    <Button type="button" size="sm" variant="ghost" className="ml-auto size-8 px-0" aria-label={t("close")} onClick={onClose}><X aria-hidden className="size-4" /></Button>
  </div>;
}

export function TaskPlanDialog({ draft, timeZone, onClose, onSaved }: {
  draft: PlanDraft; timeZone: string; onClose: () => void;
  onSaved: (id: string, selection: PlanSelection, block: TaskTimeBlock | null) => void;
}) {
  const t = useTranslations("Calendar");
  const locale = useLocale();
  const [date, setDate] = useState(draft.date);
  const [start, setStart] = useState(draft.start);
  const [end, setEnd] = useState(draft.end);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState(false);
  const id = useRef(draft.slot?.id);
  const title = draft.slot?.title ?? draft.task?.title;
  const project = draft.slot?.projectName ?? draft.task?.projectName;
  const endsTomorrow = end < start;
  const block = taskBlockFromWallTime(date, start, endsTomorrow ? addCalendarDays(date, 1) : date, end, timeZone);

  async function save(remove = false) {
    if (pending || (remove && !draft.slot)) return;
    if (!remove && !block) {
      setError(t("invalidPlanInterval"));
      return;
    }
    const slotId = id.current ??= crypto.randomUUID();
    const previous = draft.slot && { startsAt: draft.slot.startsAt, endsAt: draft.slot.endsAt };
    const payload = remove ? { action: "remove", id: slotId, previous }
      : previous ? { action: "move", id: slotId, previous, block }
        : { action: "create", id: slotId, taskId: draft.task?.id, block };
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/calendar/task-plans", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      if (!response.ok) {
        setError(t(response.status === 409 ? "planChanged" : "planSaveFailed"));
        return;
      }
      onSaved(slotId, draft, remove ? null : block);
    } catch {
      setError(t("planSaveFailed"));
    } finally {
      setPending(false);
    }
  }

  return <Dialog isOpen title={t(draft.slot ? "editPlan" : "planTask")} closeLabel={t("close")} closeDisabled={pending}
    onRequestClose={() => { if (!pending) onClose(); }} className="h-auto max-w-lg" headerClassName="py-1.5 sm:py-2">
    <form onSubmit={event => { event.preventDefault(); void save(); }} className="min-h-0 overflow-y-auto">
      <div className="space-y-4 px-4 py-4 sm:px-6">
        <div className="min-w-0"><p className="break-words text-sm font-semibold">{title}</p><p className="mt-0.5 break-words text-xs text-[var(--ui-text-muted)]">{project}</p></div>
        <FormField label={t("startDate")}><DatePicker locale={locale} required aria-label={t("startDate")} value={date} disabled={pending} onValueChange={value => { if (value) setDate(value); setError(""); }} /></FormField>
        <div className="grid grid-cols-2 gap-3">
          <FormField label={t("startTime")} className="min-w-0 grid-cols-[minmax(0,1fr)]"><TimePicker editable locale={locale} inputProps={{ "aria-label": t("startTime"), "data-dialog-initial-focus": true, className: "w-0" }} value={start} disabled={pending} onValueChange={value => { setStart(value); setError(""); }} /></FormField>
          <FormField label={t("endTime")} className="min-w-0 grid-cols-[minmax(0,1fr)]"><TimePicker editable locale={locale} inputProps={{ "aria-label": t("endTime"), className: "w-0" }} value={end} disabled={pending} onValueChange={value => { setEnd(value); setError(""); }} /></FormField>
        </div>
        {endsTomorrow ? <p className="text-xs text-[var(--ui-text-muted)]">{t("planEndsTomorrow")}</p> : null}
        {error ? <p role="alert" className="text-sm text-[var(--ui-danger-text)]">{error}</p> : null}
      </div>
      <footer className="flex flex-wrap items-center gap-2 border-t border-[var(--ui-border-subtle)] px-4 py-3 sm:px-6">
        {draft.slot ? <Button type="button" size="compact" variant="ghost" disabled={pending} className="mr-auto text-[var(--ui-danger-text)]"
          onClick={() => removing ? void save(true) : setRemoving(true)}>{t(removing ? "confirmRemovePlan" : "removePlan")}</Button> : null}
        <div className="ml-auto flex items-center gap-2"><Button type="button" size="compact" variant="ghost" disabled={pending} onClick={onClose}>{t("cancel")}</Button>
          <Button type="submit" size="compact" disabled={pending}>{pending ? t("saving") : t("savePlan")}</Button></div>
      </footer>
    </form>
  </Dialog>;
}

export function getPlanDraft(selection: PlanSelection, date: string, minute: number, timeZone: string): PlanDraft {
  const duration = selection.slot ? taskBlockMinutes(selection.slot) : 60;
  const startMinute = Math.min(1425, Math.floor(minute / 15) * 15);
  const clock = (value: number) => `${String(Math.floor(value / 60) % 24).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
  const start = clock(startMinute);
  let end = clock(Math.min(1440, startMinute + duration));
  try {
    const startMs = Date.parse(zonedWallTimeToIso(`${date}T${start}`, timeZone));
    const midnight = Date.parse(zonedWallTimeToIso(`${addCalendarDays(date, 1)}T00:00`, timeZone));
    end = instantToWallInput(new Date(Math.min(midnight, startMs + duration * 60_000)).toISOString(), timeZone).slice(11);
  } catch {
    // An unavailable local time remains editable in the slot form.
  }
  return { ...selection, date, start, end };
}
