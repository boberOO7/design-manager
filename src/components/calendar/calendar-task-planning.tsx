"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { TimePicker } from "@/components/ui/time-picker";
import { addCalendarDays, instantToWallInput, zonedWallTimeToIso } from "@/lib/calendar";
import { taskBlockFromWallTime, taskBlockMinutes, type TaskTimeBlock } from "@/lib/task-work-timeline";
import type { CalendarItem } from "@/types/calendar";

export type PlanSlot = Extract<CalendarItem, { source: "task_plan_slot" }>;
export type PlanDraft = { slot: PlanSlot; date: string; start: string; end: string };

export function CalendarWorkStatus({ status, onRetry }: { status: "loading" | "error"; onRetry: () => void }) {
  const t = useTranslations("Calendar");
  return status === "loading"
    ? <span role="status" className="text-xs text-[var(--ui-text-muted)]">{t("loadingWorkIntervals")}</span>
    : <span role="alert" className="flex items-center gap-2 text-xs text-[var(--ui-danger-text)]">{t("workIntervalsFailed")}
      <Button type="button" size="sm" variant="ghost" className="min-h-8" onClick={onRetry}>{t("retryWorkIntervals")}</Button>
    </span>;
}

export function TaskPlanDialog({ draft, timeZone, onClose, onSaved }: {
  draft: PlanDraft; timeZone: string; onClose: () => void;
  onSaved: (slot: PlanSlot, block: TaskTimeBlock | null) => void;
}) {
  const t = useTranslations("Calendar");
  const locale = useLocale();
  const [date, setDate] = useState(draft.date);
  const [start, setStart] = useState(draft.start);
  const [end, setEnd] = useState(draft.end);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState(false);
  const { slot } = draft;
  const endsTomorrow = end < start;
  const block = taskBlockFromWallTime(date, start, endsTomorrow ? addCalendarDays(date, 1) : date, end, timeZone);

  async function save(remove = false) {
    if (pending) return;
    if (!remove && !block) {
      setError(t("invalidPlanInterval"));
      return;
    }
    const previous = { startsAt: slot.startsAt, endsAt: slot.endsAt };
    const payload = remove ? { action: "remove", id: slot.id, previous }
      : { action: "move", id: slot.id, previous, block };
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/calendar/task-plans", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      if (!response.ok) {
        setError(t(response.status === 409 ? "planChanged" : "planSaveFailed"));
        return;
      }
      onSaved(slot, remove ? null : block);
    } catch {
      setError(t("planSaveFailed"));
    } finally {
      setPending(false);
    }
  }

  return <Dialog isOpen title={t("editPlan")} closeLabel={t("close")} closeDisabled={pending}
    onRequestClose={() => { if (!pending) onClose(); }} className="h-auto max-w-lg" headerClassName="py-1.5 sm:py-2">
    <form onSubmit={event => { event.preventDefault(); void save(); }} className="min-h-0 overflow-y-auto">
      <div className="space-y-4 px-4 py-4 sm:px-6">
        <div className="min-w-0"><p className="break-words text-sm font-semibold">{slot.title}</p><p className="mt-0.5 break-words text-xs text-[var(--ui-text-muted)]">{slot.projectName}</p></div>
        <FormField label={t("startDate")}><DatePicker locale={locale} required aria-label={t("startDate")} value={date} disabled={pending} onValueChange={value => { if (value) setDate(value); setError(""); }} /></FormField>
        <div className="grid grid-cols-2 gap-3">
          <FormField label={t("startTime")} className="min-w-0 grid-cols-[minmax(0,1fr)]"><TimePicker editable locale={locale} inputProps={{ "aria-label": t("startTime"), "data-dialog-initial-focus": true, className: "w-0" }} value={start} disabled={pending} onValueChange={value => { setStart(value); setError(""); }} /></FormField>
          <FormField label={t("endTime")} className="min-w-0 grid-cols-[minmax(0,1fr)]"><TimePicker editable locale={locale} inputProps={{ "aria-label": t("endTime"), className: "w-0" }} value={end} disabled={pending} onValueChange={value => { setEnd(value); setError(""); }} /></FormField>
        </div>
        {endsTomorrow ? <p className="text-xs text-[var(--ui-text-muted)]">{t("planEndsTomorrow")}</p> : null}
        {error ? <p role="alert" className="text-sm text-[var(--ui-danger-text)]">{error}</p> : null}
      </div>
      <footer className="flex flex-wrap items-center gap-2 border-t border-[var(--ui-border-subtle)] px-4 py-3 sm:px-6">
        <Button type="button" size="compact" variant="ghost" disabled={pending} className="mr-auto text-[var(--ui-danger-text)]"
          onClick={() => removing ? void save(true) : setRemoving(true)}>{t(removing ? "confirmRemovePlan" : "removePlan")}</Button>
        <div className="ml-auto flex items-center gap-2"><Button type="button" size="compact" variant="ghost" disabled={pending} onClick={onClose}>{t("cancel")}</Button>
          <Button type="submit" size="compact" disabled={pending}>{pending ? t("saving") : t("savePlan")}</Button></div>
      </footer>
    </form>
  </Dialog>;
}

export function getPlanDraft(slot: PlanSlot, date: string, minute: number, timeZone: string): PlanDraft {
  const duration = taskBlockMinutes(slot);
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
  return { slot, date, start, end };
}
