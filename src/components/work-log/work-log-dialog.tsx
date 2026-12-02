"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { CalendarClock, BriefcaseBusiness, ChevronLeft, ChevronRight, ListTodo, LockKeyhole, Plus, RotateCcw, ShieldCheck, Utensils, X } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { addCalendarDays, instantToDateOnly, instantToWallInput, parseDateOnly, startOfMondayWeek } from "@/lib/calendar";
import { dailyWorkLogSchema, groupWorkLogRows, INTERNAL_WORK_TYPES, isWithinLunchLimit, isWorkLogDateEditable, previewWorkLogWeek, summarizeLoggedTime, weeklyWorkLogSchema, workLogBusyBlocksSchema, workLogInputSchema, workLogRowKey, type WeeklyWorkLog, type WorkLogRow } from "@/lib/work-log";
import { taskBlockMinutes, taskBlocksMinutes, taskTimeBlockSchema, taskTimeBlocksSchema, type TaskTimeBlock } from "@/lib/task-work-timeline";
import { buildWorkLogDraft, clearWorkLogDraft, readLastWorkLogDraftDate, readWorkLogDraft, restoreWorkLogDraft, writeWorkLogDraft } from "@/lib/work-log-draft";
import { WorkLogRangeFields } from "./work-log-intervals";
import { WorkLogGroup } from "./work-log-group";
import { WorkLogWeek } from "./work-log-week";
import { WorkLogTimeline } from "./work-log-timeline";
import { WorkLogChoiceSelect } from "./work-log-choice-select";
import styles from "./work-log-dialog.module.css";
import type { DailyWorkLog } from "@/data/queries/work-log";

function replaceInterval(blocks: readonly TaskTimeBlock[], previous: TaskTimeBlock | undefined, next: TaskTimeBlock | undefined) {
  const intervals = blocks.filter(block => block.startsAt !== previous?.startsAt);
  if (next) intervals.push(next);
  return intervals.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}

export function WorkLogDialog({ onClose, initialDate, initialTaskId, resumeDraft, onSaved }: {
  onClose: () => void; initialDate?: string; initialTaskId?: string; resumeDraft?: boolean; onSaved?: () => void;
}) {
  const t = useTranslations("WorkLog");
  const locale = useLocale();
  const router = useRouter();
  const today = instantToDateOnly(new Date().toISOString());
  const [date, setDate] = useState(() => initialDate && isWorkLogDateEditable(initialDate, today) ? initialDate : today);
  const weekDate = startOfMondayWeek(date);
  const [weeks, setWeeks] = useState<Record<string, WeeklyWorkLog>>({});
  const week = weeks[weekDate];
  const [loadingDay, setLoadingDay] = useState(true);
  const [loadingWeek, setLoadingWeek] = useState(true);
  const [weekError, setWeekError] = useState("");
  const [catchUpDates, setCatchUpDates] = useState<string[]>([]);
  const [data, setData] = useState<DailyWorkLog | null>(null);
  const [rows, setRows] = useState<DailyWorkLog["rows"]>([]);
  const [lunchBreaks, setLunchBreaks] = useState<TaskTimeBlock[]>([]);
  const [adding, setAdding] = useState(false);
  const [addingOthers, setAddingOthers] = useState(false);
  const [addingInternal, setAddingInternal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [view, setView] = useState<"list" | "timeline">("timeline");
  const [listVisited, setListVisited] = useState(false);
  const [invalidRanges, setInvalidRanges] = useState<ReadonlySet<string>>(() => new Set());
  const draftDateChecked = useRef(false);
  const storedDraft = useRef<string | null>(null);
  const hasInvalidRange = invalidRanges.size > 0;
  const dateLocked = saving || dirty || hasInvalidRange;
  const navigationHint = hasInvalidRange ? t("finishIntervals") : dirty ? t("saveBeforeSwitch") : undefined;
  const setRangeValidity = useCallback((id: string, invalid: boolean) => {
    setInvalidRanges(current => {
      if (current.has(id) === invalid) return current;
      const next = new Set(current);
      if (invalid) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const duration = (minutes: number) => t("duration", { hours: Math.floor(Math.round(minutes) / 60), minutes: Math.round(minutes) % 60 });

  const editorDisabled = saving || loadingDay || data?.date !== date || !isWorkLogDateEditable(date, today);
  const weekDisabled = loadingWeek || !week || Boolean(weekError);
  const visibleError = error || weekError;

  useEffect(() => {
    const controller = new AbortController();
    setLoadingDay(true); setError(""); setAdding(false); setAddingOthers(false); setAddingInternal(false); setDirty(false);
    const params = new URLSearchParams({ date });
    if (date === initialDate && initialTaskId) params.set("taskId", initialTaskId);
    void fetch(`/api/work-log?${params}`, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("Unable to load log");
      const log = dailyWorkLogSchema.parse(await response.json());
      if (controller.signal.aborted) return;
      let savedDraft: ReturnType<typeof readWorkLogDraft> = null;
      try {
        const storage = window.localStorage;
        if (resumeDraft && !draftDateChecked.current) {
          draftDateChecked.current = true;
          const draftDate = readLastWorkLogDraftDate(storage, log.draftScope);
          if (draftDate && draftDate !== date && isWorkLogDateEditable(draftDate, today)) { setDate(draftDate); return; }
        }
        savedDraft = readWorkLogDraft(storage, log.draftScope, date);
      } catch { /* Storage can be unavailable in the browser. */ }
      const draft = savedDraft && log.fixedLunch
        ? { ...savedDraft.draft, lunchBreaks: undefined }
        : savedDraft?.draft;
      const restored = draft ? restoreWorkLogDraft(log, draft) : null;
      storedDraft.current = savedDraft?.raw ?? null;
      setData(log);
      setLunchBreaks(restored?.lunchBreaks ?? log.lunchBreaks);
      setRows(restored?.rows ?? log.rows);
      setDirty(restored !== null);
      setLoadingDay(false);
    }).catch(() => { if (!controller.signal.aborted) { setError(t("loadFailed")); setLoadingDay(false); } });
    return () => controller.abort();
  }, [date, attempt, t, initialDate, initialTaskId, resumeDraft, today]);

  useEffect(() => {
    if (!dirty || loadingDay || data?.date !== date) return;
    const draft = buildWorkLogDraft(data, rows, lunchBreaks);
    try {
      if (draft) storedDraft.current = writeWorkLogDraft(window.localStorage, data.draftScope, date, draft);
      else if (storedDraft.current) {
        clearWorkLogDraft(window.localStorage, data.draftScope, date, storedDraft.current);
        storedDraft.current = null;
      }
    } catch { /* The editor can still save normally without browser storage. */ }
    if (!draft) setDirty(false);
  }, [data, date, dirty, loadingDay, lunchBreaks, rows]);

  useEffect(() => {
    const controller = new AbortController();
    setLoadingWeek(true); setWeekError("");
    void fetch(`/api/work-log?mode=week&date=${weekDate}`, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("Unable to load week");
      const loaded = weeklyWorkLogSchema.parse(await response.json());
      if (!controller.signal.aborted) { setWeeks(current => ({ ...current, [loaded.start]: loaded })); setLoadingWeek(false); }
    }).catch(() => { if (!controller.signal.aborted) { setWeekError(t("loadFailed")); setLoadingWeek(false); } });
    return () => controller.abort();
  }, [weekDate, attempt, t]);

  function openDay(day: string) {
    if (dateLocked || catchUpDates.length || !isWorkLogDateEditable(day, today)) return;
    setDate(day);
  }

  function navigateWeek(offset: number) {
    if (dateLocked) return;
    const target = addCalendarDays(date, offset);
    setCatchUpDates([]);
    setDate(isWorkLogDateEditable(target, today) ? target : today);
  }

  function catchUp() {
    if (!week || weekDisabled || dateLocked) return;
    const missing = week.days.filter(day => day.missing && day.date < today).map(day => day.date);
    if (!missing.length) return;
    setCatchUpDates(missing); setDate(missing[0]);
  }

  const total = summarizeLoggedTime(rows, data?.calendar.minutes ?? 0);
  const visibleWeek = week && dirty && !loadingDay && data?.date === date
    ? previewWorkLogWeek(week, date, rows, data.calendar.minutes) : week;
  const hasMissingDays = week?.days.some(day => day.missing && day.date < today);
  const dayMinutes = data?.date === date ? total.totalMinutes : visibleWeek?.days.find(day => day.date === date)?.totalMinutes;
  const weekEnd = addCalendarDays(weekDate, 6);
  const currentYear = today.slice(0, 4);
  const showYear = !weekDate.startsWith(currentYear) || !weekEnd.startsWith(currentYear);
  const weekRange = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: showYear ? "numeric" : undefined })
    .formatRange(parseDateOnly(weekDate), parseDateOnly(weekEnd));
  const rowKeys = new Set(rows.map(workLogRowKey));
  const dayBlocks = useMemo(() => [...rows.flatMap(row => row.time_blocks ?? []), ...lunchBreaks, ...(data?.fixedLunch ? [data.fixedLunch] : [])], [data?.fixedLunch, rows, lunchBreaks]);

  function changeInterval(row: WorkLogRow, previous: TaskTimeBlock | undefined, next: TaskTimeBlock | undefined) {
    if (previous?.startsAt === next?.startsAt && previous?.endsAt === next?.endsAt) return;
    const key = workLogRowKey(row);
    setDirty(true);
    setRows(current => {
      const source = current.find(item => workLogRowKey(item) === key) ?? row;
      const blocks = replaceInterval(source.time_blocks ?? [], previous, next);
      const updated = {
        ...source, time_blocks: blocks,
        minutes: previous ? source.minutes - taskBlockMinutes(previous) + (next ? taskBlockMinutes(next) : 0)
          : Math.max(source.minutes, taskBlocksMinutes(blocks)),
      };
      return current.some(item => workLogRowKey(item) === key)
        ? current.map(item => workLogRowKey(item) === key ? updated : item)
        : [...current, updated];
    });
  }

  function changeLunch(previous: TaskTimeBlock | undefined, next: TaskTimeBlock | undefined) {
    if (previous?.startsAt === next?.startsAt && previous?.endsAt === next?.endsAt) return;
    setDirty(true);
    setLunchBreaks(current => replaceInterval(current, previous, next));
  }

  function removeStoredDraft() {
    if (!data || !storedDraft.current) return;
    try { clearWorkLogDraft(window.localStorage, data.draftScope, data.date, storedDraft.current); }
    catch { /* Storage can be unavailable in the browser. */ }
    storedDraft.current = null;
  }

  function discardDraft() {
    if (!data || editorDisabled) return;
    removeStoredDraft();
    setRows(data.rows); setLunchBreaks(data.lunchBreaks); setDirty(false); setError("");
  }

  async function save() {
    if (!data || editorDisabled || hasInvalidRange) return;
    const lunchChanged = JSON.stringify(lunchBreaks) !== JSON.stringify(data.lunchBreaks);
    if (lunchChanged && !isWithinLunchLimit(lunchBreaks)) { setError(t("lunchDurationExceeded")); return; }
    const input = workLogInputSchema.safeParse({ date: data.date, timerSnapshot: data.timerSnapshot,
      lunchBreaks: lunchChanged ? lunchBreaks : undefined, entries: rows.filter(row => row.minutes > 0).map(row => ({
      internal_activity_type: row.internal_activity_type, activity_kind: row.activity_kind, task_id: row.task_id, review_round_id: row.review_round_id, correction_id: row.correction_id, minutes: row.minutes, time_blocks: row.time_blocks,
    })) });
    if (!input.success) { setError(t("durationInvalid")); return; }
    setSaving(true); setError("");
    try {
      const response = await fetch("/api/work-log", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input.data) });
      if (response.status === 409) {
        const conflict: unknown = await response.json().catch(() => null);
        if (conflict && typeof conflict === "object" && "reason" in conflict && conflict.reason === "lunch_policy_conflict") {
          const fixedLunch = taskTimeBlockSchema.nullable().safeParse("fixedLunch" in conflict ? conflict.fixedLunch : undefined);
          const latestLunchBreaks = taskTimeBlocksSchema.safeParse("lunchBreaks" in conflict ? conflict.lunchBreaks : undefined);
          if (fixedLunch.success && latestLunchBreaks.success) {
            setData(current => current ? { ...current, fixedLunch: fixedLunch.data, lunchBreaks: latestLunchBreaks.data } : current);
            if (fixedLunch.data) setLunchBreaks([]);
            else if (!lunchChanged) setLunchBreaks(latestLunchBreaks.data);
          }
          setError(fixedLunch.success && fixedLunch.data
            ? t(lunchChanged ? "fixedLunchOverrideRejected" : "fixedLunchConflict")
            : t("lunchPolicyRefreshed"));
          setSaving(false);
          return;
        }
        if (conflict && typeof conflict === "object" && "reason" in conflict && conflict.reason === "calendar_conflict") {
          const latest = workLogBusyBlocksSchema.safeParse("busyBlocks" in conflict ? conflict.busyBlocks : undefined);
          if (latest.success) setData(current => current ? { ...current, busyBlocks: latest.data } : current);
          setError(t("calendarConflictOnSave"));
          setSaving(false);
          return;
        }
        if (conflict && typeof conflict === "object" && "reason" in conflict && conflict.reason === "interval_conflict") {
          setError(t("intervalOverlap"));
          setSaving(false);
          return;
        }
      }
      if (!response.ok) throw new Error("Save failed");
      removeStoredDraft();
      router.refresh(); onSaved?.(); setDirty(false); setSaving(false);
      if (catchUpDates.length > 1) {
        setCatchUpDates(current => current.slice(1)); setDate(catchUpDates[1]); setAttempt(value => value + 1);
      } else {
        setCatchUpDates([]); setAttempt(value => value + 1);
      }
    } catch { setError(t("saveFailed")); setSaving(false); }
  }

  return <Dialog isOpen hideHeader ariaLabel={t("title")} closeLabel={t("close")} closeDisabled={saving}
    onRequestClose={() => { if (!saving) onClose(); }}
    className={`max-w-[60rem] ${styles.dialog} ${view === "timeline" ? styles.timelineDialog : ""}`}>
    <header className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 border-b border-[var(--ui-border)] px-4 py-2 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:gap-x-3 sm:px-6">
      <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-4">
        <h2 className="text-base font-semibold">{t("title")}</h2>
        {process.env.NODE_ENV === "development" && <a href="/dev/work-log/calendar-day.html" target="_blank" rel="noopener noreferrer"
          className="inline-flex min-h-9 items-center gap-1 rounded-sm text-sm text-[var(--ui-text-secondary)] underline-offset-4 hover:underline focus-visible:underline">
          {t("designPreviews")} <span aria-hidden="true">↗</span>
        </a>}
      </div>
      <SegmentedControl ariaLabel={t("logView")} className="col-span-2 row-start-2 sm:col-span-1 sm:col-start-2 sm:row-start-1"
        items={[{ value: "list", label: t("listView") }, { value: "timeline", label: t("timelineView") }]} value={view}
        disabled={saving || hasInvalidRange} onValueChange={value => { if (value === "list") setListVisited(true); setView(value); }} />
      <button type="button" disabled={saving} aria-label={t("close")} onClick={onClose}
        className="col-start-2 row-start-1 flex size-11 sm:col-start-3 shrink-0 items-center justify-center rounded-[var(--ui-radius-control)] text-[var(--ui-text-secondary)] transition-colors duration-200 hover:bg-[var(--ui-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] disabled:opacity-50"><X aria-hidden className="size-5" /></button>
    </header>
    {loadingDay ? <span role="status" className="sr-only">{t("loading")}</span> : null}
    <div className="shrink-0 border-b border-[var(--ui-border)] px-4 py-2 sm:px-6">
      <nav className={styles.weekNavigation} aria-label={t("week")} aria-description={navigationHint} title={navigationHint}>
        <DatePicker locale={locale} required max={today} aria-label={t("date")} aria-description={weekRange}
          data-work-log-date={date} displayLabel={weekRange} className={styles.weekRange} value={date}
          disabled={dateLocked || catchUpDates.length > 0} onValueChange={value => { if (value && isWorkLogDateEditable(value, today)) setDate(value); }} />
        <button type="button" className={`${styles.iconAction} ${styles.previousWeek}`} disabled={dateLocked} aria-label={t("previousWeek")} onClick={() => navigateWeek(-7)}><ChevronLeft aria-hidden className="size-4" /></button>
        <div className={styles.weekStrip} aria-busy={loadingWeek}>
          <WorkLogWeek start={weekDate} week={visibleWeek} today={today} activeDate={date} disabled={dateLocked || catchUpDates.length > 0} onSelect={openDay} />
        </div>
        <button type="button" className={`${styles.iconAction} ${styles.nextWeek}`} disabled={dateLocked || weekDate >= startOfMondayWeek(today)} aria-label={t("nextWeek")} onClick={() => navigateWeek(7)}><ChevronRight aria-hidden className="size-4" /></button>
      </nav>
    </div>
    <div className={styles.views} data-loading-day={loadingDay || (data?.date !== date && !error) || undefined}>
    {listVisited ? <div data-active={view === "list"} inert={view !== "list"} aria-hidden={view !== "list"}
      className={`${styles.view} ${styles.list} space-y-4 overflow-y-auto px-4 py-4 [scrollbar-gutter:stable] sm:px-6`} data-work-log-scroll>
      {data ? <div inert={editorDisabled} aria-busy={loadingDay} className="space-y-4">
        {rows.length ? (["task", "review", "internal"] as const).map(kind => {
          const group = rows.filter(row => row.activity_kind === kind);
          if (!group.length) return null;
          const isReview = kind === "review";
          const Icon = isReview ? ShieldCheck : kind === "internal" ? BriefcaseBusiness : ListTodo;
          const label = t(isReview ? "reviews" : kind === "internal" ? "internalWork" : "tasks");
          return <section key={kind} aria-label={label}>
            <div className="flex items-center justify-between gap-3 border-b border-[var(--ui-border-subtle)] pb-2 text-xs text-[var(--ui-text-secondary)]">
              <h3 className="flex items-center gap-2 font-semibold"><Icon aria-hidden className={`size-4 ${isReview ? "text-[var(--ui-info-text)]" : kind === "internal" ? "text-[var(--ui-violet-text)]" : ""}`} />{label}<span className="font-normal text-[var(--ui-text-muted)]">· {group.length}</span></h3>
              <span className="shrink-0 tabular-nums text-[var(--ui-text-muted)]">{duration(group.reduce((sum, row) => sum + row.minutes, 0))}</span>
            </div>
            {groupWorkLogRows(group).map(projectStage => <WorkLogGroup key={`${data.date}:${projectStage.key}`} group={projectStage} date={data.date} focusTaskId={initialTaskId} disabled={editorDisabled}
              dayBlocks={dayBlocks} busyBlocks={data.busyBlocks}
              onChange={(key, minutes) => { setDirty(true); setRows(current => current.map(row => workLogRowKey(row) === key ? { ...row, minutes } : row)); }}
              onIntervalChange={changeInterval} onRangeValidityChange={setRangeValidity}
              onRemove={key => { setDirty(true); setRows(current => current.filter(row => workLogRowKey(row) !== key)); }}
              onAllocate={allocated => {
                const byKey = new Map(allocated.map(row => [workLogRowKey(row), row.minutes]));
                setDirty(true);
                setRows(current => current.map(row => { const minutes = byKey.get(workLogRowKey(row)); return minutes === undefined ? row : { ...row, minutes }; }));
              }} />)}
          </section>;
        }) : !data.fixedLunch && !lunchBreaks.length ? <p className="text-sm text-[var(--ui-text-muted)]">{t("empty")}</p> : null}
        {data.fixedLunch || lunchBreaks.length ? <section className="border-t border-[var(--ui-border-subtle)]" aria-label={t("lunchBreak")}>
          <div className={styles.entry}>
            <div className="flex min-w-0 items-center gap-2 text-sm font-medium text-[var(--ui-warning-text)]">
              <Utensils aria-hidden className="size-4 shrink-0" />{t("lunchBreak")}{data.fixedLunch ? <LockKeyhole aria-hidden className="size-3 shrink-0 text-[var(--ui-text-muted)]" /> : null}
            </div>
            <div className={styles.entryFields}>
              {data.fixedLunch ? <div className={styles.rangeFields} role="group" aria-label={t("fixedLunchLabel")}>
                {[[t("intervalStart"), instantToWallInput(data.fixedLunch.startsAt).slice(11)],
                  [t("intervalEnd"), instantToWallInput(data.fixedLunch.endsAt).slice(11)],
                  [t("durationLabel"), duration(taskBlockMinutes(data.fixedLunch))]].map(([label, value]) =>
                  <div key={label} className={styles.timeField}><span>{label}</span><span className="tabular-nums font-semibold text-[var(--ui-text)]">{value}</span></div>)}
              </div> : lunchBreaks.map((block, index) => <WorkLogRangeFields key={index} date={data.date} title={t("lunchBreak")} block={block} blocks={dayBlocks} busyBlocks={data.busyBlocks} editDuration
                disabled={editorDisabled} lunchBlocks={lunchBreaks} onChange={changeLunch} onValidityChange={setRangeValidity} />)}
            </div>
          </div>
        </section> : null}
        <div className="space-y-2">
          <Button type="button" variant="ghost" size="sm" disabled={editorDisabled} aria-expanded={adding} onClick={() => { setAdding(value => !value); setAddingOthers(false); setAddingInternal(false); }}><Plus aria-hidden className="mr-1 size-4" />{t("addWork")}</Button>
          {data.canLogInternalWork ? <Button type="button" variant="ghost" size="sm"
            disabled={editorDisabled || INTERNAL_WORK_TYPES.every(type => rows.some(row => row.internal_activity_type === type))}
            aria-expanded={addingInternal} onClick={() => { setAddingInternal(value => !value); setAdding(false); }}
          ><Plus aria-hidden className="mr-1 size-4" />{t("internalWork")}</Button> : null}
          {data.canLogInternalWork ? <div aria-hidden={!addingInternal} inert={!addingInternal}
            className={`grid transition-[grid-template-rows] duration-200 motion-reduce:transition-none ${addingInternal ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
            <div className="min-h-0 overflow-hidden"><div className="flex flex-wrap gap-1">
              {INTERNAL_WORK_TYPES.map(type => <Button key={type} type="button" variant="ghost" size="sm"
                disabled={editorDisabled || rows.some(row => row.internal_activity_type === type)}
                onClick={() => {
                  setDirty(true); setAddingInternal(false);
                  setRows(current => [...current, { activity_kind: "internal", internal_activity_type: type, task_id: null,
                    review_round_id: null, minutes: 0, projectId: null, stage: null, stageName: null, title: null, projectName: null, roundNumber: null }]);
                }}>{t(`internal_${type}`)}</Button>)}
            </div></div>
          </div> : null}
          <div aria-hidden={!adding} inert={!adding} className={`grid transition-[grid-template-rows] duration-200 motion-reduce:transition-none ${adding ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
            <div className="min-h-0 overflow-hidden"><div className="space-y-2">
              {addingOthers ? <p className="text-xs font-medium text-[var(--ui-text-secondary)]">{t("otherStudioTasks")}</p> : null}
              <WorkLogChoiceSelect key={data.date} date={data.date} scope={addingOthers ? "other" : "personal"}
                excludedKeys={rowKeys} disabled={editorDisabled || !adding} onSelect={row => {
                  setRows(current => current.some(item => workLogRowKey(item) === workLogRowKey(row)) ? current : [...current, row]);
                  setAdding(false);
                }} />
              <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => setAddingOthers(value => !value)}>{t(addingOthers ? "yourWork" : "otherStudioTasks")}</Button>
            </div></div>
          </div>
        </div>
        {data.calendar.categories.length ? <section aria-label={t("calendar")} className="space-y-2 border-t border-[var(--ui-border)] pt-3">
          <p className="text-xs font-medium text-[var(--ui-text-secondary)]">{t("calendar")}</p>
          {data.calendar.categories.map(category => <p key={category.eventType} className="flex justify-between gap-3 text-xs text-[var(--ui-text-muted)]"><span>{t(`event_${category.eventType}`)}</span><span className="whitespace-nowrap tabular-nums">{category.minutes ? duration(category.minutes) : t("allDay")}</span></p>)}
          <p className="text-[11px] text-[var(--ui-text-muted)]">{t("calendarSource")}</p>
        </section> : null}
      </div> : null}
    </div> : null}
    {data ? <div data-active={view === "timeline"} inert={view !== "timeline" || editorDisabled} aria-hidden={view !== "timeline"} className={styles.view}>
      <WorkLogTimeline key={data.date} date={data.date} rows={rows} lunchBreaks={lunchBreaks} fixedLunch={data.fixedLunch ?? null} dayBlocks={dayBlocks} busyBlocks={data.busyBlocks}
        workdayGuide={data.workdayGuide} canLogInternalWork={data.canLogInternalWork} disabled={editorDisabled || view !== "timeline"}
        invalid={hasInvalidRange} onIntervalChange={changeInterval} onLunchChange={changeLunch} onRangeValidityChange={setRangeValidity} />
    </div> : null}
    </div>
    {visibleError ? <p role="alert" className="shrink-0 border-t border-[var(--ui-border-subtle)] px-4 py-1 text-sm text-[var(--ui-danger-text)] sm:px-6">{visibleError}<Button type="button" size="sm" variant="ghost" disabled={dateLocked} onClick={() => setAttempt(value => value + 1)}>{t("retry")}</Button></p> : null}
    <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--ui-border)] px-4 py-3 sm:px-6">
      <div className="space-y-1">
        <p className="text-sm"><span className="text-[var(--ui-text-muted)]">{t("total")} </span><strong className="font-semibold tabular-nums" data-work-log-total>{dayMinutes === undefined ? "—" : duration(dayMinutes)}</strong></p>
        <p className="text-xs text-[var(--ui-text-muted)]">{t("weeklyTotal")} <span className="tabular-nums" data-work-log-week-total>{visibleWeek ? duration(visibleWeek.totals.totalMinutes) : "—"}</span></p>
      </div>
      <div className="flex items-center justify-end gap-1 sm:gap-2">
        <Button type="button" size="sm" variant="ghost" className={`gap-1.5 px-2 ${dirty && !hasInvalidRange ? "" : "invisible"}`}
          disabled={!dirty || hasInvalidRange || editorDisabled} title={t("discardDraft")} onClick={discardDraft}>
          <RotateCcw aria-hidden className="size-4" /><span className="sr-only md:not-sr-only">{t("discardDraft")}</span>
        </Button>
        {catchUpDates.length ? <p className="text-xs text-[var(--ui-text-secondary)]">{t("catchUpRemaining", { count: catchUpDates.length })}</p>
          : hasMissingDays ? <Button type="button" variant="ghost" size="sm" className="gap-1.5 px-2" title={t("fillMissing")} disabled={dateLocked || weekDisabled} onClick={catchUp}>
            <CalendarClock aria-hidden className="size-4" /><span className="sr-only sm:not-sr-only">{t("fillMissing")}</span>
          </Button> : null}
        <Button type="button" size="sm" disabled={!data || editorDisabled || hasInvalidRange} onClick={() => void save()}>{saving ? t("saving") : catchUpDates.length ? t("saveAndContinue") : t("save")}</Button>
      </div>
    </footer>
  </Dialog>;
}
