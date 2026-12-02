"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { RotateCcw, Trash2 } from "lucide-react";
import { TimePicker } from "@/components/ui/time-picker";
import { Tooltip } from "@/components/ui/tooltip";
import { instantToDateOnly, instantToWallInput } from "@/lib/calendar";
import { buildTaskTimeBlock, canPlaceTaskTimeBlock, taskBlockMinutes, taskBlocksMinutes, type TaskTimeBlock } from "@/lib/task-work-timeline";
import { isWithinLunchLimit, parseWorkLogDuration } from "@/lib/work-log";
import styles from "./work-log-dialog.module.css";

export type ChangeWorkLogInterval = (previous: TaskTimeBlock | undefined, next: TaskTimeBlock | undefined) => void;
export type SetWorkLogRangeValidity = (id: string, invalid: boolean) => void;

export const workLogTimeControl = "h-9 min-w-0 gap-1 px-2 tabular-nums";

export function WorkLogRangeFields({ date, title, block, blocks, busyBlocks, disabled, durationControl, editDuration, lunchBlocks, compact, onChange, onValidityChange }: {
  date: string;
  title: string;
  block?: TaskTimeBlock;
  blocks: readonly TaskTimeBlock[];
  busyBlocks: readonly TaskTimeBlock[];
  disabled: boolean;
  durationControl?: ReactNode;
  editDuration?: boolean;
  lunchBlocks?: readonly TaskTimeBlock[];
  compact?: boolean;
  onChange: ChangeWorkLogInterval;
  onValidityChange: SetWorkLogRangeValidity;
}) {
  const t = useTranslations("WorkLog");
  const locale = useLocale();
  const id = useId();
  const [draft, setDraft] = useState<{ start: string; end: string; error: string; duration?: string } | null>(null);
  const start = draft?.start ?? (block ? instantToWallInput(block.startsAt).slice(11) : "");
  const end = draft?.end ?? (block ? endTime(block.endsAt) : "");

  useEffect(() => () => onValidityChange(id, false), [id, onValidityChange]);

  function endTime(instant: string) {
    return instantToDateOnly(instant) === date ? instantToWallInput(instant).slice(11) : "24:00";
  }

  function commit(start: string, end: string, next = buildTaskTimeBlock(date, start, end), duration?: string) {
    const unchanged = block && next && Date.parse(block.startsAt) === Date.parse(next.startsAt) && Date.parse(block.endsAt) === Date.parse(next.endsAt);
    const currentLimitBlocks = lunchBlocks ?? blocks;
    const nextLimitBlocks = [...currentLimitBlocks.filter(other => other !== block), ...(next ? [next] : [])];
    const exceedsLunchLimit = lunchBlocks !== undefined && !isWithinLunchLimit(nextLimitBlocks)
      && taskBlocksMinutes(nextLimitBlocks) > taskBlocksMinutes(currentLimitBlocks);
    const error = !start && !end ? ""
      : !start || !end ? t("intervalIncomplete")
        : !next ? t("intervalInvalid")
          : unchanged ? ""
              : exceedsLunchLimit ? t("lunchDurationExceeded")
            : !canPlaceTaskTimeBlock(next, busyBlocks) ? t("intervalCalendarConflict")
              : !canPlaceTaskTimeBlock(next, blocks.filter(other => other !== block)) ? t("intervalOverlap") : "";
    onValidityChange(id, Boolean(error));
    if (error) { setDraft({ start, end, error, duration }); return; }
    setDraft(null);
    if (!unchanged && (next || block)) onChange(block, next ?? undefined);
  }

  function changeDuration(value: string) {
    const minutes = parseWorkLogDuration(value);
    const restOfDay = buildTaskTimeBlock(date, start, "24:00");
    const startsAt = block && instantToWallInput(block.startsAt).slice(11) === start ? block.startsAt : restOfDay?.startsAt;
    if (!minutes || !startsAt || !restOfDay || minutes > taskBlockMinutes({ startsAt, endsAt: restOfDay.endsAt })) {
      onValidityChange(id, true);
      setDraft({ start, end, duration: value, error: t("intervalDurationInvalid") });
      return;
    }
    const endsAt = new Date(Date.parse(startsAt) + minutes * 60_000).toISOString();
    commit(start, endTime(endsAt), { startsAt, endsAt }, value.trim());
  }

  const minutes = block ? taskBlockMinutes(block) : 0;
  const duration = draft?.duration ?? `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  const removeLabel = t(draft ? "discardIntervalDraft" : "removeInterval");
  const ActionIcon = draft ? RotateCcw : Trash2;
  const invalidTimes = Boolean(draft && draft.duration === undefined);

  return <div className="min-w-0">
    <div className={styles.rangeFields} data-compact={compact || undefined}>
      <label className={styles.timeField}>
        {t("intervalStart")}
        <TimePicker editable locale={locale} value={start} disabled={disabled} onValueChange={value => commit(value.trim(), end)}
          className={workLogTimeControl} inputProps={{ "aria-label": `${t("intervalStart")} · ${title}`, "aria-invalid": invalidTimes, "aria-describedby": invalidTimes ? id : undefined, placeholder: "––:––", className: "w-0" }} />
      </label>
      <label className={styles.timeField}>
        {t("intervalEnd")}
        <TimePicker editable locale={locale} value={end} disabled={disabled} onValueChange={value => commit(start, value.trim())}
          className={workLogTimeControl} inputProps={{ "aria-label": `${t("intervalEnd")} · ${title}`, "aria-invalid": invalidTimes, "aria-describedby": invalidTimes ? id : undefined, placeholder: "––:––", className: "w-0" }} />
      </label>
      {editDuration ? <label className={styles.timeField} data-interval-duration>
        {t("durationLabel")}
        <TimePicker editable mode="duration" locale={locale} value={duration} disabled={disabled} onValueChange={changeDuration}
          className={workLogTimeControl} inputProps={{ "aria-label": t("durationFor", { activity: title }), "aria-invalid": draft?.duration !== undefined, "aria-describedby": draft?.duration !== undefined ? id : undefined, className: "w-0" }} />
      </label> : durationControl}
      {block || draft ? <Tooltip content={removeLabel}><button type="button" disabled={disabled} aria-label={removeLabel}
        className={styles.iconAction} data-danger={draft ? undefined : true} data-range-action
        onClick={() => { setDraft(null); onValidityChange(id, false); if (block && !draft) onChange(block, undefined); }}>
        <ActionIcon aria-hidden className="size-4" />
      </button></Tooltip> : null}
    </div>
    {draft ? <p id={id} role="status" className="mt-1 text-xs text-[var(--ui-danger-text)]">{draft.error}</p> : null}
  </div>;
}
