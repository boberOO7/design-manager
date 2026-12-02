"use client";

import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { BriefcaseBusiness, Clock3, GripVertical, LockKeyhole, ShieldCheck, Utensils, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { APPLICATION_TIME_ZONE, formatCalendarTime, getTimedWeekLayout, getTimedWeekSegments, instantToDateOnly } from "@/lib/calendar";
import { getWeekEventBounds } from "@/lib/calendar-week-edit";
import { CALENDAR_APPROVED_TIME_OFF_TONE, CALENDAR_TIME_OFF_ICON, getCalendarEventTypeConfig } from "@/lib/calendar-event-types";
import { canStartWeekPointerGesture, getWeekPointerMinute, getWeekSelectionMinutes, isWeekSelectionDrag } from "@/lib/calendar-week-selection";
import { buildTaskTimeBlock, canPlaceTaskTimeBlock, isTaskBlockOnDay, taskBlockMinutes, taskBlocksMinutes, type TaskTimeBlock } from "@/lib/task-work-timeline";
import { formatDayMinute, MAX_LUNCH_MINUTES, type WorkdayGuide } from "@/lib/workday-guide";
import { INTERNAL_WORK_TYPES, isWithinLunchLimit, workLogRowKey, type WorkLogBusyBlock, type WorkLogRow } from "@/lib/work-log";
import type { CalendarItem } from "@/types/calendar";
import { WorkLogChoiceSelect } from "./work-log-choice-select";
import { WorkLogRangeFields, type ChangeWorkLogInterval, type SetWorkLogRangeValidity } from "./work-log-intervals";
import styles from "./work-log-dialog.module.css";

const HOUR_HEIGHT = 48;
const PIXELS_PER_MINUTE = HOUR_HEIGHT / 60;
const LUNCH_KEY = "lunch";
const FIXED_LUNCH_KEY = "fixed-lunch";
const hours = Array.from({ length: 24 }, (_, hour) => hour);

type MinuteRange = { startMinute: number; endMinute: number };
type Activity = { key: string; title: string; blocks: TaskTimeBlock[]; row: WorkLogRow | null; locked?: boolean };
type Placement = { activity: Activity; block?: TaskTimeBlock };
type Mode = "select" | "place" | "move" | "resize";
type Gesture = Placement & { mode: Mode; pointerId: number; minute: number; x: number; y: number; moved: boolean };
type Preview = MinuteRange & Placement & { label: string; valid: boolean; calendarConflict: boolean; lunchLimitConflict: boolean; next: TaskTimeBlock | null };

function boundaryMinute(value: string, date: string) {
  if (instantToDateOnly(value) !== date) return 1440;
  const [hour, minute] = formatCalendarTime(value).split(":").map(Number);
  return hour * 60 + minute;
}

function rangeForTrayDrop(activity: Activity, minute: number): MinuteRange {
  const { startMinute } = getWeekSelectionMinutes(minute, minute);
  if (activity.key === LUNCH_KEY) {
    const available = MAX_LUNCH_MINUTES - taskBlocksMinutes(activity.blocks);
    return { startMinute, endMinute: Math.min(1440, startMinute + Math.max(0, available)) };
  }
  const remaining = (activity.row?.minutes ?? 0) - taskBlocksMinutes(activity.blocks);
  return { startMinute, endMinute: Math.min(1440, startMinute + (remaining > 0 ? remaining : 60)) };
}

function workActivity(row: WorkLogRow, fallback: string, reviewRound: string): Activity {
  const title = row.review_round_id ? `${reviewRound} · ${row.title ?? fallback}` : row.title ?? fallback;
  return { key: workLogRowKey(row), title, blocks: row.time_blocks ?? [], row };
}

function timelineCardTone(activity: Activity) {
  if (activity.key === LUNCH_KEY || activity.key === FIXED_LUNCH_KEY) return styles.lunchCard;
  if (activity.row?.activity_kind === "internal") return styles.internalCard;
  return styles.taskCard;
}

function busyPresentation(block: WorkLogBusyBlock) {
  return block.source === "calendar_event" ? getCalendarEventTypeConfig(block.eventType)
    : { Icon: CALENDAR_TIME_OFF_ICON, tone: CALENDAR_APPROVED_TIME_OFF_TONE };
}

function activityIcon(activity: Activity) {
  if (!activity.row) return Utensils;
  if (activity.row.activity_kind === "internal") return BriefcaseBusiness;
  return activity.row.review_round_id ? ShieldCheck : Clock3;
}

function TimelineCardContent({ Icon, title, label, minutes, locked, subtitle }: {
  Icon: LucideIcon; title: string; label: string; minutes: number; locked?: boolean; subtitle?: string | null;
}) {
  return <span className={styles.cardContent} data-compact={minutes <= 25 || undefined} data-stackable={minutes >= 45 || undefined}>
    <span className={styles.cardHeading}>
      <span className={styles.cardTitle}><Icon aria-hidden /><span className="truncate">{title}</span></span>
      <span className={styles.cardTime}>
        {locked ? <LockKeyhole aria-hidden /> : null}<span>{label}</span>
      </span>
    </span>
    {minutes >= 45 && subtitle ? <span className={styles.cardSubtitle}>{subtitle}</span> : null}
  </span>;
}

function ActivityCardContent({ activity, label, minutes }: { activity: Activity; label: string; minutes: number }) {
  return <TimelineCardContent Icon={activityIcon(activity)} title={activity.title} subtitle={activity.row?.projectName}
    label={label} minutes={minutes} locked={activity.locked} />;
}

export function WorkLogTimeline({ date, rows, lunchBreaks, fixedLunch, dayBlocks, busyBlocks, workdayGuide, canLogInternalWork, disabled, invalid, onIntervalChange, onLunchChange, onRangeValidityChange }: {
  date: string;
  rows: WorkLogRow[];
  lunchBreaks: TaskTimeBlock[];
  fixedLunch: TaskTimeBlock | null;
  dayBlocks: readonly TaskTimeBlock[];
  busyBlocks: readonly WorkLogBusyBlock[];
  workdayGuide: WorkdayGuide;
  canLogInternalWork: boolean;
  disabled: boolean;
  invalid: boolean;
  onIntervalChange: (row: WorkLogRow, previous: TaskTimeBlock | undefined, next: TaskTimeBlock | undefined) => void;
  onLunchChange: ChangeWorkLogInterval;
  onRangeValidityChange: SetWorkLogRangeValidity;
}) {
  const t = useTranslations("WorkLog");
  const [selectedKey, setSelectedKey] = useState("");
  const [chosenActivity, setChosenActivity] = useState<WorkLogRow>();
  const [editing, setEditing] = useState<{ key: string; start: string } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [notice, setNotice] = useState<{ text: string; invalid?: boolean } | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const suppressClick = useRef(false);
  const blockButtons = useRef(new Map<string, HTMLButtonElement>());

  const lunch = useMemo<Activity>(() => ({
    key: fixedLunch ? FIXED_LUNCH_KEY : LUNCH_KEY, title: t("lunchBreak"), row: null,
    blocks: fixedLunch ? [fixedLunch] : lunchBreaks, locked: Boolean(fixedLunch),
  }), [fixedLunch, lunchBreaks, t]);
  const workActivities = useMemo(() => rows.filter(row => row.activity_kind !== "internal").map(row => workActivity(row, t("unavailableTask"),
    t("reviewRound", { number: row.roundNumber ?? "?" }))), [rows, t]);
  const internalActivities = useMemo<Activity[]>(() => canLogInternalWork ? INTERNAL_WORK_TYPES.map(type => {
    const existing = rows.find(row => row.internal_activity_type === type);
    const row: WorkLogRow = existing ?? { activity_kind: "internal", internal_activity_type: type, task_id: null,
      review_round_id: null, minutes: 0, projectId: null, stage: null, stageName: null, title: null, projectName: null, roundNumber: null };
    const title = t(`internal_${type}`);
    return { key: workLogRowKey(row), title, blocks: row.time_blocks ?? [], row };
  }) : [], [canLogInternalWork, rows, t]);
  const activities = useMemo(() => [...workActivities, ...internalActivities, lunch], [internalActivities, lunch, workActivities]);
  const byKey = new Map(activities.map(activity => [activity.key, activity]));
  const tray = workActivities.filter(activity => activity.row?.isParticipating || activity.row?.correction_id);
  const selected = byKey.get(selectedKey) ?? (chosenActivity && workLogRowKey(chosenActivity) === selectedKey
    ? workActivity(chosenActivity, t("unavailableTask"), t("reviewRound", { number: chosenActivity.roundNumber ?? "?" })) : tray.length === 1 ? tray[0] : undefined);
  if (selected?.row && selected.row.activity_kind !== "internal" && !tray.some(activity => activity.key === selected.key)) tray.unshift(selected);
  const editActivity = editing ? byKey.get(editing.key) : undefined;
  const editBlock = editActivity?.blocks.find(block => block.startsAt === editing?.start);
  const allDayBlocks = busyBlocks.filter(block => block.allDay);
  const segments = useMemo(() => getTimedWeekLayout([
    ...getTimedWeekSegments(activities.flatMap(activity =>
    activity.blocks.map((block): CalendarItem => ({
      ...block, source: "work_log_entry", allDay: false, key: `${activity.key}/${block.startsAt}`, id: activity.key,
      title: activity.title, startDate: date, endDate: date, projectId: activity.row?.projectId ?? null,
      personIds: [], userId: "", activityKind: "task", minutes: taskBlockMinutes(block), taskId: activity.row?.task_id ?? "",
      projectName: activity.row?.projectName ?? "",
    }))), [date]).map(segment => ({ ...segment, kind: "work" as const })),
    ...busyBlocks.flatMap(block => {
      if (block.allDay) return [];
      const startMinute = boundaryMinute(block.startsAt, date);
      const endMinute = Math.min(1440, Math.max(startMinute + 1, boundaryMinute(block.endsAt, date)));
      const itemId = `${block.source}:${block.id}`;
      return [{ kind: "busy" as const, block, itemId, segmentId: itemId, date, startMinute, endMinute }];
    }),
  ]), [busyBlocks, date, activities]);
  const initialHour = useRef(Math.min(Math.max(0, Math.floor(workdayGuide.startMinute / 60) - 1),
    ...segments.map(segment => Math.floor(segment.startMinute / 60))));

  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = initialHour.current * HOUR_HEIGHT;
  }, []);

  function minuteAt(y: number) {
    return getWeekPointerMinute(y - (grid.current?.getBoundingClientRect().top ?? y), PIXELS_PER_MINUTE);
  }

  function makePreview(placement: Placement, range: MinuteRange, next: TaskTimeBlock | null): Preview {
    const calendarConflict = Boolean(next && !canPlaceTaskTimeBlock(next, busyBlocks));
    const lunchLimitConflict = placement.activity.key === LUNCH_KEY && !isWithinLunchLimit([
      ...placement.activity.blocks.filter(block => block !== placement.block),
      ...(next ? [next] : []),
    ]);
    return {
      ...placement, ...range, label: `${formatDayMinute(range.startMinute)}–${formatDayMinute(range.endMinute)}`, next, calendarConflict, lunchLimitConflict,
      valid: !!next && !calendarConflict && !lunchLimitConflict && isTaskBlockOnDay(next, date) && canPlaceTaskTimeBlock(next, dayBlocks.filter(block => block !== placement.block)),
    };
  }

  function previewRange(placement: Placement, range: MinuteRange) {
    return makePreview(placement, range, buildTaskTimeBlock(date, formatDayMinute(range.startMinute), formatDayMinute(range.endMinute)));
  }

  function previewHour(placement: Placement, range: MinuteRange, pointer?: number) {
    const hour = previewRange(placement, range);
    if (hour.valid) return hour;
    if (pointer !== undefined) {
      const minute = Math.max(range.startMinute, Math.min(range.endMinute - 1, pointer));
      return previewRange(placement, getWeekSelectionMinutes(minute, minute));
    }
    // Keyboard activation uses the first free slot when the whole hour is busy.
    for (let minute = range.startMinute; minute < range.endMinute;) {
      const slot = getWeekSelectionMinutes(minute, minute);
      const candidate = previewRange(placement, slot);
      if (candidate.valid) return candidate;
      minute = slot.endMinute;
    }
    return hour;
  }

  function previewBlock(placement: Placement & { block: TaskTimeBlock }, mode: "move" | "resize", delta: number) {
    const next = getWeekEventBounds(placement.block, mode, date, date, delta, APPLICATION_TIME_ZONE);
    if (!next || !isTaskBlockOnDay(next, date)) return null;
    return makePreview(placement, { startMinute: boundaryMinute(next.startsAt, date), endMinute: boundaryMinute(next.endsAt, date) }, next);
  }

  function updateInterval(activity: Activity, previous: TaskTimeBlock | undefined, next: TaskTimeBlock | undefined) {
    if (activity.row) onIntervalChange(activity.row, previous, next);
    else onLunchChange(previous, next);
  }

  function place(placement: Placement, candidate: Preview | null) {
    setPreview(null);
    if (!candidate?.valid || !candidate.next) {
      setNotice({ text: t(candidate?.lunchLimitConflict ? "lunchDurationExceeded" : candidate?.calendarConflict ? "intervalCalendarConflict" : candidate?.next ? "intervalOverlap" : "intervalInvalid"), invalid: true });
      return;
    }
    updateInterval(placement.activity, placement.block, candidate.next);
    setSelectedKey(placement.activity.key);
    setEditing(null);
    setNotice({ text: t("timelinePlaced", { task: placement.activity.title, range: candidate.label }) });
  }

  function selectActivity(activity: Activity) {
    if (invalid) return;
    if (activity.row && activity.row.activity_kind !== "internal") setChosenActivity({ ...activity.row, minutes: 0, time_blocks: [] });
    setSelectedKey(activity.key);
    setEditing(null);
    setNotice(null);
  }

  function begin(event: PointerEvent<HTMLButtonElement>, placement: Placement, mode: Mode) {
    suppressClick.current = false;
    if (placement.activity.locked || disabled || invalid || gesture.current || !event.isPrimary || !canStartWeekPointerGesture(event) && !(mode === "resize" && event.pointerType === "touch")) return;
    gesture.current = { ...placement, mode, pointerId: event.pointerId, minute: minuteAt(event.clientY), x: event.clientX, y: event.clientY, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function readGesture(active: Gesture, event: PointerEvent<HTMLElement>) {
    const bounds = grid.current?.getBoundingClientRect();
    const viewport = scroll.current?.getBoundingClientRect();
    if (!bounds || !viewport || event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < viewport.top || event.clientY > viewport.bottom) return null;
    const minute = minuteAt(event.clientY);
    if (active.mode === "place") return previewRange(active, rangeForTrayDrop(active.activity, minute));
    if (active.block) return previewBlock({ activity: active.activity, block: active.block }, active.mode === "resize" ? "resize" : "move", minute - active.minute);
    return previewRange(active, getWeekSelectionMinutes(active.minute, minute));
  }

  function moveGesture(event: PointerEvent<HTMLElement>) {
    const active = gesture.current;
    if (!active || event.pointerId !== active.pointerId) return;
    if (!active.moved && !isWeekSelectionDrag(active.x, active.y, event.clientX, event.clientY)) return;
    active.moved = true;
    const candidate = readGesture(active, event);
    setPreview(current => current?.startMinute === candidate?.startMinute && current?.endMinute === candidate?.endMinute
      && current?.valid === candidate?.valid ? current : candidate);
  }

  function cancelGesture() {
    if (gesture.current?.moved) suppressClick.current = true;
    gesture.current = null;
    setPreview(null);
  }

  function finishGesture(event: PointerEvent<HTMLElement>) {
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const candidate = active.moved ? readGesture(active, event) : null;
    cancelGesture();
    if (candidate) place(active, candidate);
  }

  function consumeClick(event: MouseEvent) {
    if (!suppressClick.current || !event.detail) return false;
    suppressClick.current = false;
    return true;
  }

  function renderActivity(activity: Activity) {
    const isLunch = activity.key === LUNCH_KEY || activity.key === FIXED_LUNCH_KEY;
    const isInternal = activity.row?.activity_kind === "internal";
    const Icon = isLunch ? Utensils : isInternal ? BriefcaseBusiness : GripVertical;
    const remaining = (activity.row?.minutes ?? 0) - taskBlocksMinutes(activity.blocks);
    const subtitle = isLunch ? t("lunchBreakMinutes", { minutes: taskBlocksMinutes(activity.blocks) })
      : remaining > 0 ? t("timelineUntimed", { minutes: remaining }) : activity.row?.projectName;
    return <button key={activity.key} type="button" aria-pressed={selected?.key === activity.key} disabled={disabled || activity.locked}
      onClick={event => { if (!consumeClick(event)) selectActivity(activity); }}
      onPointerDown={event => begin(event, { activity }, "place")}
      className={`${styles.trayActivity} flex min-h-12 w-full min-w-0 select-none items-center gap-2 rounded-[var(--ui-radius-control)] border px-2 py-1.5 text-left focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)] [@media(hover:hover)_and_(pointer:fine)]:enabled:cursor-grab`}
      data-lunch={isLunch || undefined} data-internal={isInternal || undefined}>
      <Icon aria-hidden className={`size-4 shrink-0 ${isLunch || isInternal ? "" : "text-[var(--ui-text-muted)]"}`} />
      <span className="min-w-0"><span className="flex items-center gap-1 text-sm font-medium leading-snug"><span className="line-clamp-2 break-words" title={activity.title}>{activity.title}</span>{activity.locked ? <LockKeyhole aria-hidden className="size-3 shrink-0" /> : null}</span>
        {subtitle ? <span className="block truncate text-[11px] text-[var(--ui-text-secondary)]">{subtitle}</span> : null}</span>
    </button>;
  }

  const newPreview = preview && !preview.block && preview.endMinute > preview.startMinute ? preview : null;
  const busyTitle = (block: WorkLogBusyBlock) => block.source === "calendar_event" ? block.title : t(`busyTimeOff.${block.requestType}`);
  const guideMarkers = [
    { minute: workdayGuide.startMinute, label: t("workdayGuideStart"), boundary: "start" },
    { minute: workdayGuide.endMinute, label: t("workdayGuideEnd"), boundary: "end" },
  ];

  return <section aria-label={t("timelineView")} className="grid h-full min-h-0 grid-rows-[fit-content(55%)_minmax(0,1fr)] md:grid-cols-[minmax(17rem,38%)_minmax(0,1fr)] md:grid-rows-1"
    onPointerMove={moveGesture} onPointerUp={finishGesture} onPointerCancel={cancelGesture} onLostPointerCapture={cancelGesture}
    onKeyDownCapture={event => { if (event.key === "Escape" && gesture.current?.moved) { event.preventDefault(); event.stopPropagation(); cancelGesture(); } }}>
    <aside className="min-h-0 min-w-0 space-y-3 overflow-y-auto border-b border-[var(--ui-border-subtle)] bg-[var(--ui-surface-subtle)] px-4 py-3 md:border-b-0 md:border-r">
      {editActivity && editBlock ? <div className="space-y-2">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <p className="min-w-0 break-words text-sm font-semibold" title={editActivity.title}>{editActivity.title}</p>
          <button type="button" disabled={invalid} className="rounded-md px-2 py-1.5 text-xs font-medium text-[var(--ui-text-secondary)] hover:bg-[var(--ui-surface-muted)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]"
            onClick={() => {
              setEditing(null); setSelectedKey(editActivity.key);
              blockButtons.current.get(`${editActivity.key}/${editBlock.startsAt}`)?.focus({ preventScroll: true });
            }}>{t("timelineDone")}</button>
        </div>
        <WorkLogRangeFields date={date} title={editActivity.title} block={editBlock} blocks={dayBlocks} busyBlocks={busyBlocks} disabled={disabled} compact
          onChange={(previous, next) => {
            updateInterval(editActivity, previous, next);
            setEditing(next ? { key: editActivity.key, start: next.startsAt } : null);
          }}
          onValidityChange={onRangeValidityChange} />
      </div> : <>
        <WorkLogChoiceSelect date={date} scope="timeline" selected={selected?.row?.activity_kind !== "internal" ? selected?.row ?? undefined : undefined}
          fixedChoices={rows.filter(row => row.activity_kind !== "internal" && (row.isParticipating || row.correction_id))}
          disabled={disabled || invalid} onSelect={row => selectActivity(byKey.get(workLogRowKey(row)) ?? workActivity(row, t("unavailableTask"),
            t("reviewRound", { number: row.roundNumber ?? "?" })))} />
        <div className="space-y-2">
          {renderActivity(lunch)}
          {internalActivities.length ? <div role="group" aria-label={t("internalWork")} className="grid grid-cols-2 gap-2">
            {internalActivities.map(renderActivity)}
          </div> : null}
        </div>
        {allDayBlocks.length ? <p className="text-xs leading-relaxed text-[var(--ui-text-secondary)]">{t("timelineBusyAllDay")}</p>
          : selected ? <p className="text-xs leading-relaxed text-[var(--ui-text-secondary)]"><span className="hidden [@media(hover:hover)_and_(pointer:fine)]:inline">{t("timelineHintMouse")}</span><span className="[@media(hover:hover)_and_(pointer:fine)]:hidden">{t("timelineHintTouch")}</span></p>
          : <p className="text-xs leading-relaxed text-[var(--ui-text-secondary)]">{t("timelineChooseActivity")}</p>}
        {tray.length ? <ul className="hidden divide-y divide-[var(--ui-border-subtle)] border-y border-[var(--ui-border-subtle)] md:block">
          {tray.map(activity => <li key={activity.key}>{renderActivity(activity)}</li>)}
        </ul> : null}
      </>}
      <p aria-live="polite" className={`text-xs ${notice?.invalid ? "text-[var(--ui-danger-text)]" : "sr-only"}`}>{notice?.text}</p>
    </aside>
    <div ref={scroll} data-work-log-timeline-scroll className="min-h-0 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]">
      {allDayBlocks.length ? <ul aria-label={t("timelineBusyAllDay")} className="sticky top-0 z-30 flex flex-wrap gap-1.5 border-b border-[var(--ui-border)] bg-[var(--ui-surface)] px-2 py-1.5">
        {allDayBlocks.map(block => {
          const { Icon, tone } = busyPresentation(block);
          return <li key={`${block.source}:${block.id}`} data-work-log-busy-block data-source={block.source} title={busyTitle(block)}
            className={`flex max-w-full min-w-0 items-center gap-1.5 rounded-sm border-l px-2 py-0.5 text-[13px] font-semibold leading-4 ${tone}`}>
            <Icon aria-hidden className="size-3.5 shrink-0" /><span className="truncate">{busyTitle(block)}</span><LockKeyhole aria-hidden className="size-3 shrink-0" />
          </li>;
        })}
      </ul> : null}
      <div className="grid grid-cols-[var(--work-log-hour-gutter)_minmax(0,1fr)] bg-[var(--ui-surface)] [--work-log-hour-gutter:3.25rem]">
        <div aria-hidden="true" className="border-r border-[var(--ui-border-subtle)]">
          {hours.map(hour => <div key={hour} className="border-b border-[var(--ui-border-subtle)] pr-2 pt-1.5 text-right text-[11px] tabular-nums text-[var(--ui-text-secondary)]" style={{ height: HOUR_HEIGHT }}>{formatDayMinute(hour * 60)}</div>)}
        </div>
        <div ref={grid} className={`${styles.timelineGrid} relative`} data-lunch={selected?.key === LUNCH_KEY || undefined}
          data-internal={selected?.row?.activity_kind === "internal" || undefined}
          data-busy-all-day={allDayBlocks.length ? "" : undefined} data-gesture-preview={preview ? "" : undefined}>
          {hours.map(hour => {
            const range = { startMinute: hour * 60, endMinute: (hour + 1) * 60 };
            const label = `${formatDayMinute(range.startMinute)}–${formatDayMinute(range.endMinute)}`;
            return <button key={hour} type="button" data-work-log-slot={hour} disabled={disabled || invalid || !selected || allDayBlocks.length > 0}
              aria-label={selected ? t("timelineSlot", { activity: selected.title, range: label }) : label}
              className={styles.timelineSlot}
              style={{ height: HOUR_HEIGHT }}
              onPointerDown={event => { if (selected) begin(event, { activity: selected }, "select"); }}
              onClick={event => {
                if (consumeClick(event) || !selected || invalid) return;
                const placement = { activity: selected };
                place(placement, previewHour(placement, range, event.detail ? minuteAt(event.clientY) : undefined));
              }}>
              {selected ? <span aria-hidden="true" className={styles.slotLabel}>
                <TimelineCardContent Icon={activityIcon(selected)} title={selected.title} label={label} minutes={60} />
              </span> : null}
            </button>;
          })}
          {guideMarkers.map(({ minute, label, boundary }) => <div key={boundary} data-workday-guide={boundary}
            className="pointer-events-none absolute right-0 left-[calc(-1*var(--work-log-hour-gutter))] z-[1] border-t border-dashed border-[var(--ui-border-strong)]"
            style={{ top: Math.min(minute * PIXELS_PER_MINUTE, hours.length * HOUR_HEIGHT - 1) }}>
            <span className={`absolute right-2 rounded bg-[var(--ui-surface)] px-1.5 text-[10px] font-medium tabular-nums text-[var(--ui-text-secondary)] ${minute < 30 || (boundary === "end" && minute <= 1410) ? "top-0.5" : "bottom-0.5"}`}>
              {label} · {formatDayMinute(minute)}
            </span>
          </div>)}
          {segments.map(segment => {
            if (segment.kind === "busy") {
              const { block, startMinute, endMinute, column, columnCount } = segment;
              const title = busyTitle(block);
              const label = `${formatDayMinute(startMinute)}–${formatDayMinute(endMinute)}`;
              const { Icon, tone } = busyPresentation(block);
              return <article key={segment.itemId} aria-label={t("timelineBusyBlock", { title, range: label })}
                data-work-log-busy-block data-source={block.source} title={`${title} · ${label}`}
                className={`${styles.timeBlock} absolute z-[1] overflow-hidden rounded-sm border-l ${tone}`}
                style={{ top: startMinute * PIXELS_PER_MINUTE + 1, height: Math.max(12, (endMinute - startMinute) * PIXELS_PER_MINUTE - 2),
                  left: `calc(${column / columnCount * 100}% + 3px)`, width: `calc(${100 / columnCount}% - 6px)` }}>
                <TimelineCardContent Icon={Icon} title={title} label={label} minutes={endMinute - startMinute} locked />
              </article>;
            }
            const item = segment.item;
            if (item.source !== "work_log_entry" || item.allDay) return null;
            const activity = byKey.get(item.id);
            const block = activity?.blocks.find(block => block.startsAt === item.startsAt);
            if (!activity || !block) return null;
            const placement = { activity, block };
            const moving = preview?.activity.key === activity.key && preview.block?.startsAt === block.startsAt && preview.endMinute > preview.startMinute ? preview : null;
            const position = moving ?? segment;
            const label = `${formatDayMinute(position.startMinute)}–${formatDayMinute(position.endMinute)}`;
            const active = editing?.key === item.id && editing.start === block.startsAt;
            const visibleMinutes = position.endMinute - position.startMinute;
            const description = [item.title, label, item.projectName].filter(Boolean).join(", ");
            function openBlock(event: MouseEvent) {
              if (invalid || consumeClick(event)) return;
              setEditing({ key: item.id, start: placement.block.startsAt }); setNotice(null);
            }
            return <div key={item.key} className={`${styles.timeBlock} absolute rounded-md border ${timelineCardTone(activity)}
                ${moving ? "z-20" : "z-[1] focus-within:z-10"} ${moving && !moving.valid ? styles.invalidPreview : ""}`}
              role={activity.locked ? "group" : undefined} aria-label={activity.locked ? description : undefined} title={activity.locked ? description : undefined}
              data-editing={active || undefined} data-short={visibleMinutes <= 30 || undefined} data-work-log-drag-preview={moving ? "" : undefined}
              style={{ top: position.startMinute * PIXELS_PER_MINUTE + 1, height: Math.max(12, visibleMinutes * PIXELS_PER_MINUTE - 2),
                left: `calc(${segment.column / segment.columnCount * 100}% + 3px)`, width: `calc(${100 / segment.columnCount}% - 6px)` }}>
              {activity.locked ? <div className="h-full overflow-hidden">
                <ActivityCardContent activity={activity} label={label} minutes={visibleMinutes} />
              </div> : <>
              <button ref={node => { if (node) blockButtons.current.set(item.key, node); else blockButtons.current.delete(item.key); }}
                type="button" disabled={disabled} aria-label={description} aria-pressed={active} title={description}
                onPointerDown={event => begin(event, placement, "move")} onClick={openBlock}
                className={`${styles.blockButton} flex h-full w-full select-none flex-col justify-start overflow-hidden rounded-[inherit] text-left focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)] aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-current [@media(hover:hover)_and_(pointer:fine)]:cursor-grab`}>
                <ActivityCardContent activity={activity} label={label} minutes={visibleMinutes} />
              </button>
              <button type="button" disabled={disabled} aria-label={t("timelineResize", { task: item.title })}
                className={styles.resizeHandle} onPointerDown={event => begin(event, placement, "resize")} onClick={openBlock}>
                <span aria-hidden="true" />
              </button>
              </>}
            </div>;
          })}
          {newPreview ? <div aria-hidden="true" data-work-log-drag-preview data-short={newPreview.endMinute - newPreview.startMinute <= 30 || undefined}
            className={`${styles.previewBlock} pointer-events-none absolute inset-x-[3px] z-20 flex flex-col overflow-hidden rounded-md border
              ${timelineCardTone(newPreview.activity)} ${newPreview.valid ? "" : styles.invalidPreview}`}
            style={{ top: newPreview.startMinute * PIXELS_PER_MINUTE + 1, height: Math.max(12, (newPreview.endMinute - newPreview.startMinute) * PIXELS_PER_MINUTE - 2) }}>
            <ActivityCardContent activity={newPreview.activity} label={newPreview.label} minutes={newPreview.endMinute - newPreview.startMinute} />
          </div> : null}
        </div>
      </div>
    </div>
  </section>;
}
