"use client";

import { getStageLabel } from "@/lib/task-stages";
import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { ChevronDown, FolderKanban, X } from "lucide-react";
import { loadMyTaskDetails } from "@/app/(app)/my-tasks/task-actions";
import { ReviewActionButton } from "./review-action-button";
import { TaskDetailsDrawer } from "./task-details-drawer";
import { TaskReviewWaiting } from "./task-review-badge";
import { TaskSelectionButton } from "./task-selection-button";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Drawer } from "@/components/ui/drawer";
import { FormField, Textarea } from "@/components/ui/form-field";
import { UserAvatar } from "@/components/ui/user-avatar";
import { getPriorityBadgeStyle } from "@/lib/semantic-styles";
import { TaskPriorityIcon } from "@/components/tasks/task-select-presentation";
import { canWorkOnTaskInProject, isProjectLifecycleStatus } from "@/lib/project-lifecycle";
import { formatReviewElapsed, reviewGroupElapsed, reviewTimerForRound } from "@/lib/review-timer";
import { useReviewTimer } from "@/hooks/use-review-timer";
import type { TaskReviewQueueItem } from "@/data/queries/task-reviews";
import { Tooltip } from "@/components/ui/tooltip";
import { eligibleReviewSelection, selectReviewRange, toggleReviewSelection } from "@/lib/review-queue-selection";

const rowGrid = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-3 px-4 py-3 @min-[76rem]:grid-cols-[minmax(9.5rem,2fr)_minmax(9.5rem,1fr)_7.5rem_6.5rem_6rem_27rem_2.25rem]";

export function TaskReviewQueue({ rounds, currentUserId, stageNames }: {
  rounds: TaskReviewQueueItem[]; currentUserId: string; stageNames: Record<string, string>;
}) {
  const t = useTranslations("Tasks");
  const timerText = useTranslations("ReviewTimer");
  const priority = useTranslations("Priority");
  const stages = useTranslations("TaskStages");
  const common = useTranslations("Common");
  const router = useRouter();
  const searchParams = useSearchParams();
  const focusedRequest = useRef<string | null>(null);
  const timer = useReviewTimer();
  const [expanded, setExpanded] = useState<string[]>([]);
  const [selection, setSelection] = useState<{ roundIds: string[]; anchorId?: string }>({ roundIds: [] });
  const [resolving, setResolving] = useState(false);
  const [rework, setRework] = useState<{ rounds: TaskReviewQueueItem[]; sessionId?: string } | null>(null);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [detailRound, setDetailRound] = useState<TaskReviewQueueItem | null>(null);
  const [details, setDetails] = useState<Awaited<ReturnType<typeof loadMyTaskDetails>>>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const drawerOpenRef = useRef(false);
  const detailRequest = useRef(0);
  const resolutionPending = useRef(false);
  const queueRef = useRef<HTMLUListElement>(null);
  const scopeId = useId();
  const disabled = resolving || timer.pending;
  const selected = eligibleReviewSelection(selection.roundIds, rounds, currentUserId);
  const groups = new Map<string, TaskReviewQueueItem[]>();
  for (const round of rounds) {
    const key = `${round.task.project.id}:${round.task.stage}`;
    groups.set(key, [...(groups.get(key) ?? []), round]);
  }
  const ownActive = timer.snapshot?.sessions.find(session => session.state === "active" && session.user_id === currentUserId);
  const showReviewer = rounds.some(round => round.reviewer_id !== currentUserId);

  useEffect(() => {
    setSelection(current => {
      const roundIds = eligibleReviewSelection(current.roundIds, rounds, currentUserId).map(round => round.id);
      return { roundIds, anchorId: roundIds.length ? current.anchorId : undefined };
    });
  }, [rounds, currentUserId]);

  useEffect(() => {
    const clear = (event: KeyboardEvent) => { if (event.key === "Escape") setSelection({ roundIds: [] }); };
    window.addEventListener("keydown", clear);
    return () => window.removeEventListener("keydown", clear);
  }, []);

  const openDetails = useCallback((round: TaskReviewQueueItem) => {
    const request = ++detailRequest.current;
    drawerOpenRef.current = true;
    setDetailRound(round); setDetails(null); setLoadFailed(false); setDrawerOpen(false);
    void loadMyTaskDetails(round.task.id, round.task.project.id).then(result => {
      if (request !== detailRequest.current || !drawerOpenRef.current) return;
      setDetails(result); setLoadFailed(!result); setDrawerOpen(true);
    }).catch(() => {
      if (request === detailRequest.current && drawerOpenRef.current) { setLoadFailed(true); setDrawerOpen(true); }
    });
  }, []);

  function closeDetails() {
    detailRequest.current += 1; drawerOpenRef.current = false; setDrawerOpen(false);
  }

  function clearDetails() {
    if (!drawerOpenRef.current) { setDetailRound(null); setDetails(null); }
  }

  function projectLink(projectId: string, taskId?: string) {
    return <Tooltip content={t("goToProject")}><Link href={`/projects/${projectId}${taskId ? `?task=${taskId}` : ""}`} aria-label={t("goToProject")}
      className="pointer-events-auto relative z-10 flex size-9 items-center justify-center rounded-lg text-[var(--ui-text-muted)] transition-colors hover:bg-[var(--ui-surface-muted)] hover:text-[var(--ui-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] @max-[76rem]:col-start-2 @max-[76rem]:row-start-1 @max-[76rem]:justify-self-end">
      <FolderKanban aria-hidden className="size-4" />
    </Link></Tooltip>;
  }

  async function resolve(target: { rounds: TaskReviewQueueItem[]; sessionId?: string }, action: "approved" | "rework") {
    if (disabled || resolutionPending.current || (action === "rework" && !comment.trim())) return;
    resolutionPending.current = true;
    setResolving(true); setError(null);
    const remaining = [...target.rounds];
    try {
      // Account the frozen shared membership once before resolving each current reviewer step.
      if (target.sessionId && !await timer.control({ action: "pause", sessionId: target.sessionId })) throw new Error(t("updateFailed"));
      for (const round of target.rounds) {
        const response = await fetch(`/api/tasks/${round.task.id}/review`, { method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, round_id: round.id, reviewer_id: round.reviewer_id, ...(action === "rework" ? { comment: comment.trim() } : {}) }) });
        if (!response.ok) throw new Error(t("updateFailed"));
        remaining.shift();
      }
      setRework(null); setComment("");
    } catch {
      setError(t("updateFailed"));
      if (action === "rework") setRework({ ...target, rounds: remaining });
    } finally {
      // Partial batches retain successful transitions and refresh the unfinished queue.
      window.dispatchEvent(new Event("review-timer-change"));
      await timer.reload().catch(() => setError(timerText("failed")));
      router.refresh();
      resolutionPending.current = false; setResolving(false);
    }
  }

  const focusReview = useCallback((roundId: string | null, groupKey: string | null) => {
    if (groupKey) {
      if (!rounds.some(round => `${round.task.project.id}:${round.task.stage}` === groupKey)) return false;
      setExpanded(current => current.includes(groupKey) ? current : [...current, groupKey]);
      const group = queueRef.current?.querySelector(`[data-review-group="${groupKey}"]`);
      const control = group?.querySelector<HTMLButtonElement>("[data-review-group-toggle], [data-review-open]");
      control?.focus({ preventScroll: true });
      control?.scrollIntoView({ block: "start", behavior: "auto" });
      return true;
    }
    const round = rounds.find(round => round.id === roundId);
    if (!round) return false;
    openDetails(round);
    return true;
  }, [rounds, openDetails]);

  useEffect(() => {
    const roundId = searchParams.get("review");
    const groupKey = searchParams.get("reviewGroup");
    const request = groupKey ?? roundId;
    if (request && focusedRequest.current !== request && focusReview(roundId, groupKey)) focusedRequest.current = request;
    const onFocus = () => { focusReview(roundId, groupKey); };
    window.addEventListener("review-queue-focus", onFocus);
    return () => window.removeEventListener("review-queue-focus", onFocus);
  }, [searchParams, focusReview]);

  function renderRound(round: TaskReviewQueueItem, canBatchSelect = false) {
    const state = reviewTimerForRound(timer.snapshot, round.id, round.reviewer_id, timer.serverNow);
    const shared = state.state === "active" && (state.session?.members.length ?? 0) > 1;
    const own = round.reviewer_id === currentUserId;
    const isSelected = selected.some(item => item.id === round.id);
    function selectRound(range: boolean) {
      if (!own || disabled || ownActive) return;
      setSelection(current => {
        if (range) return selectReviewRange(current.anchorId, round, rounds, currentUserId);
        const roundIds = toggleReviewSelection(current.roundIds, round, rounds, currentUserId);
        return { roundIds, anchorId: roundIds.length ? round.id : undefined };
      });
    }
    return <div key={round.id} data-review-row={round.id} data-review-selected={isSelected} className={`${rowGrid} relative border-t border-[var(--ui-border-subtle)] transition-colors duration-200 ${isSelected || state.state === "active" && !shared ? "bg-[var(--ui-info-surface)]" : ""}`}>
      <TaskSelectionButton data-review-open aria-pressed={isSelected} aria-label={t("openTask", { name: round.task.title })} onSelect={selectRound} onOpen={() => openDetails(round)}
        className={`absolute inset-0 cursor-pointer transition-colors duration-200 ${isSelected ? "hover:bg-[var(--ui-info-surface)]" : "hover:bg-[var(--ui-surface-subtle)]"} focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ui-focus)] motion-reduce:transition-none`} />
      <div className="pointer-events-none relative min-w-0">
        <Tooltip content={round.task.project.name}><p className="truncate text-xs text-[var(--ui-text-muted)]" tabIndex={0}>{round.task.project.name}</p></Tooltip>
        <Tooltip content={round.task.title}><p className="line-clamp-2 text-sm font-medium text-[var(--ui-text)] max-sm:[overflow-wrap:anywhere]" tabIndex={0}>{round.task.title}</p></Tooltip>
      </div>
      <div className="pointer-events-none relative flex min-w-0 items-center gap-2 @max-[76rem]:col-start-1 @max-[76rem]:row-start-2">
        <UserAvatar decorative size="boardCard" name={round.task.assignee?.full_name} imageUrl={round.task.assignee?.avatar_url} />
        <span className="min-w-0 break-words text-xs leading-5 text-[var(--ui-text-secondary)]">{round.task.assignee?.full_name ?? t("unassigned")}</span>
      </div>
      <div className="pointer-events-none relative min-w-0 space-y-1 @max-[76rem]:col-start-1 @max-[76rem]:row-start-3">
        <p className="text-xs font-medium text-[var(--ui-info-text)]">{round.correction_id ? `${t("corrections")} · ` : ""}{t("reviewRound", { number: round.round_number })}</p>
        <TaskReviewWaiting submittedAt={round.submitted_at} />
        {showReviewer ? <p className="truncate text-xs text-[var(--ui-text-muted)]">{t("reviewer")}: {round.reviewer?.full_name ?? t("unknown")}</p> : null}
      </div>
      <span className={`pointer-events-none relative inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium @max-[76rem]:col-start-2 @max-[76rem]:row-start-2 @max-[76rem]:justify-self-end ${getPriorityBadgeStyle(round.task.priority).className}`}><TaskPriorityIcon priority={round.task.priority} />{priority(round.task.priority)}</span>
      <div className="pointer-events-none relative min-w-0 space-y-1 text-xs @max-[76rem]:col-start-2 @max-[76rem]:row-start-3 @max-[76rem]:text-right">
        <p className={state.state === "active" ? "font-medium text-[var(--ui-info-text)]" : "text-[var(--ui-text-muted)]"}>{timerText(shared ? "inGroup" : state.state)}</p>
        {state.state !== "waiting" && !shared ? <p data-review-elapsed className="tabular-nums">{formatReviewElapsed(state.seconds)}</p> : null}
      </div>
      <div data-review-actions className="pointer-events-none relative z-10 flex min-w-0 flex-wrap items-center justify-end gap-x-1 gap-y-0.5 max-sm:[&_button]:min-h-11 sm:flex-nowrap sm:gap-0.5 @max-[76rem]:col-span-2 @max-[76rem]:row-start-4">
        {own && canBatchSelect && !ownActive ? <label className="pointer-events-auto mr-auto flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg focus-within:ring-2 focus-within:ring-[var(--ui-focus)] sm:hidden">
          <input type="checkbox" aria-label={timerText("selectReview", { name: round.task.title })} checked={isSelected} disabled={disabled} onChange={() => selectRound(false)} className="size-4 accent-[var(--ui-action-primary)]" />
        </label> : null}
        {own && state.state === "waiting" ? <ReviewActionButton action="start" disabled={disabled || !timer.snapshot || Boolean(ownActive)} onClick={() => void timer.control({ action: "start", roundIds: [round.id] })}>{timerText("start")}</ReviewActionButton> : null}
        {own && state.state === "paused" ? <ReviewActionButton action="start" disabled={disabled || !timer.snapshot || Boolean(ownActive)} onClick={() => void timer.control({ action: "start", roundIds: [round.id] })}>{timerText("resume")}</ReviewActionButton> : null}
        {own && state.state === "active" && state.session ? <ReviewActionButton action="pause" disabled={disabled} onClick={() => { const sessionId = state.session?.id; if (sessionId) void timer.control({ action: "pause", sessionId }); }}>{timerText("pause")}</ReviewActionButton> : null}
        {(state.state === "active" || state.state === "paused" || !own) ? <>
          <ReviewActionButton action="approve" disabled={disabled} onClick={() => void resolve({ rounds: [round] }, "approved")}>{t("reviewApprove")}</ReviewActionButton>
          <ReviewActionButton action="rework" disabled={disabled} onClick={() => { setRework({ rounds: [round] }); setComment(""); setError(null); }}>{t("reviewSendBack")}</ReviewActionButton>
        </> : null}
      </div>
      {projectLink(round.task.project.id, round.task.id)}
    </div>;
  }

  return <div className="@container">
    {rounds.length ? <p className="mb-2 hidden text-xs text-[var(--ui-text-muted)] sm:block">{timerText("selectionHelp")}</p> : null}
    {timer.error ? <p role="alert" className="mb-3 text-sm text-[var(--ui-danger-text)]">{timerText(timer.error === "conflict" ? "overlap" : "failed")}</p> : null}
    {error && !rework ? <p role="alert" className="mb-3 text-sm text-[var(--ui-danger-text)]">{error}</p> : null}
    {!rounds.length ? <p className="py-10 text-center text-sm text-[var(--ui-text-muted)]">{t("reviewQueueEmpty")}</p> : <ul data-atelier-review-queue ref={queueRef} aria-label={t("reviewQueue")} className="border-x border-b border-[var(--ui-border)] bg-[var(--ui-surface)]">
      {[...groups].map(([key, items], index) => {
        if (items.length === 1) return <li key={key} data-review-group={key}>{renderRound(items[0])}</li>;
        const eligible = items.filter(round => round.reviewer_id === currentUserId);
        const session = ownActive?.members.some(member => items.some(round => round.id === member.round_id)) ? ownActive
          : timer.snapshot?.sessions.find(s => s.state === "active" && s.members.some(member => items.some(round => round.id === member.round_id)));
        const sharedTarget = session?.user_id === currentUserId && session.members.length > 1
          ? { sessionId: session.id, rounds: eligible.filter(round => session.members.some(member => member.round_id === round.id && !member.finished_at)) } : null;
        const paused = eligible.some(round => reviewTimerForRound(timer.snapshot, round.id, round.reviewer_id, timer.serverNow).state === "paused");
        const groupState = session ? "active" : paused ? "paused" : "waiting";
        const open = expanded.includes(key);
        const contentId = `${scopeId}-${index}`;
        const stage = stageNames[key] ?? getStageLabel(items[0].task.stage, stages);
        return <li key={key} data-review-group={key}>
          <div className={`${rowGrid} relative border-t border-[var(--ui-border)] ${session ? "bg-[var(--ui-info-surface)]" : "bg-[var(--ui-surface-subtle)]"}`}>
            <button type="button" data-review-group-toggle aria-expanded={open} aria-controls={contentId} onClick={() => setExpanded(current => open ? current.filter(value => value !== key) : [...current, key])}
              className="absolute inset-0 scroll-mt-24 transition-colors duration-200 hover:bg-[var(--ui-surface-muted)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ui-focus)] motion-reduce:transition-none">
              <span className="sr-only">{items[0].task.project.name} · {stage}</span>
            </button>
            <div className="pointer-events-none relative flex min-w-0 items-center gap-2">
              <ChevronDown aria-hidden className={`size-4 shrink-0 text-[var(--ui-text-muted)] transition-transform duration-200 motion-reduce:transition-none ${open ? "" : "-rotate-90"}`} />
              <span className="min-w-0"><Tooltip content={items[0].task.project.name}><span className="block truncate text-sm font-medium" tabIndex={0}>{items[0].task.project.name}</span></Tooltip><span className="block truncate text-xs text-[var(--ui-text-muted)]">{stage}</span></span>
            </div>
            <span aria-hidden className="hidden @min-[76rem]:block" />
            <span className="pointer-events-none relative text-xs text-[var(--ui-text-muted)] @max-[76rem]:col-start-1 @max-[76rem]:row-start-2">{timerText("reviewCount", { count: items.length })}</span>
            <span aria-hidden className="hidden @min-[76rem]:block" />
            <div className="pointer-events-none relative min-w-0 space-y-1 text-xs @max-[76rem]:col-start-2 @max-[76rem]:row-start-2 @max-[76rem]:text-right">
              <p className={session ? "font-medium text-[var(--ui-info-text)]" : "text-[var(--ui-text-muted)]"}>{timerText(groupState)}</p>
              {session && session.members.length > 1 ? <p data-review-group-elapsed className="tabular-nums">{formatReviewElapsed(reviewGroupElapsed(timer.snapshot, session, timer.serverNow))}</p> : paused ? <p className="tabular-nums">{formatReviewElapsed(eligible.reduce((sum, round) => sum + reviewTimerForRound(timer.snapshot, round.id, round.reviewer_id, timer.serverNow).seconds, 0))}</p> : null}
            </div>
            <div data-review-group-actions className="pointer-events-none relative z-10 flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5 max-sm:[&_button]:min-h-11 sm:flex-nowrap sm:justify-end sm:gap-0.5 sm:overflow-x-auto @max-[76rem]:col-span-2 @max-[76rem]:row-start-3">
              {session?.user_id === currentUserId ? <ReviewActionButton action="pause" disabled={disabled} onClick={() => void timer.control({ action: "pause", sessionId: session.id })}>{timerText(session.members.length > 1 ? "pauseGroup" : "pause")}</ReviewActionButton>
                : eligible.length >= 2 ? <ReviewActionButton action="start" disabled={disabled || !timer.snapshot || Boolean(ownActive)} onClick={() => void timer.control({ action: "start", roundIds: eligible.map(round => round.id) })}>{timerText(paused ? "resumeGroup" : "startGroup")}</ReviewActionButton> : null}
              {sharedTarget?.rounds.length ? <>
                <ReviewActionButton action="approve" disabled={disabled} onClick={() => void resolve(sharedTarget, "approved")}>{timerText("approveGroup")}</ReviewActionButton>
                <ReviewActionButton action="rework" disabled={disabled} onClick={() => { setRework(sharedTarget); setComment(""); setError(null); }}>{timerText("sendBackGroup")}</ReviewActionButton>
              </> : null}
            </div>
            {projectLink(items[0].task.project.id)}
          </div>
          <div id={contentId} aria-hidden={!open} inert={!open} className={`grid transition-[grid-template-rows] duration-200 motion-reduce:transition-none ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
            <div className="min-h-0 overflow-hidden">{items.map(round => renderRound(round, eligible.length > 1))}</div>
          </div>
        </li>;
      })}
    </ul>}
    {selected.length ? <div data-review-selection-toolbar role="toolbar" aria-label={timerText("selectedCount", { count: selected.length })} className="sticky bottom-4 z-40 mx-auto mt-4 flex w-max max-w-[calc(100%-2rem)] sm:fixed sm:left-1/2 sm:mt-0 sm:-translate-x-1/2 flex-wrap items-center justify-between gap-2 rounded-[var(--ui-radius-control)] border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-2 shadow-[var(--ui-shadow-popover)] transition-opacity duration-200 starting:opacity-0 motion-reduce:transition-none">
      <span className="text-xs font-medium text-[var(--ui-text-secondary)]" role="status">{timerText("selectedCount", { count: selected.length })}</span>
      <div className="flex items-center gap-1 max-sm:[&_button]:min-h-11">
        <ReviewActionButton action="start" disabled={disabled || !timer.snapshot || Boolean(ownActive)} onClick={() => {
          void timer.control({ action: "start", roundIds: selected.map(round => round.id) }).then(started => { if (started) setSelection({ roundIds: [] }); });
        }}>{timerText("start")}</ReviewActionButton>
        <Button size="sm" variant="ghost" disabled={disabled} onClick={() => setSelection({ roundIds: [] })}>{timerText("clearSelection")}</Button>
      </div>
    </div> : null}
    {detailRound && loadFailed ? <Drawer title={t("taskDetails")} className="w-full max-w-[40rem]" isOpen={drawerOpen} onClose={closeDetails} onExited={clearDetails}>
      <div className="flex items-center justify-between border-b border-[var(--ui-border)] p-4">
        <h2 className="font-semibold">{detailRound.task.title}</h2>
        <Button size="sm" variant="ghost" aria-label={t("closeTaskDetails")} onClick={closeDetails}><X aria-hidden className="size-4" /></Button>
      </div>
      <p className="p-4 text-sm text-[var(--ui-text-muted)]" role={loadFailed ? "alert" : "status"}>{loadFailed ? t("loadFailed") : common("loading")}</p>
      {loadFailed ? <Button variant="outline" className="mx-4" onClick={() => openDetails(detailRound)}>{t("retryLoad")}</Button> : null}
    </Drawer> : null}
    {details ? <TaskDetailsDrawer key={details.task.id} task={details.task} currentUserId={currentUserId} members={details.members}
      canManageTasks={details.canManageTasks} isOpen={drawerOpen} onClose={closeDetails} onExited={clearDetails}
      isProjectReadOnly={!canWorkOnTaskInProject({ projectStatus: details.project.status, archivedAt: details.project.archived_at, stage: details.task.stage, stageKind: details.task.stageKind })}
      projectStatus={isProjectLifecycleStatus(details.project.status) ? details.project.status : undefined}
      onTaskUpdated={task => setDetails(current => current?.task.id === task.id ? { ...current, task } : current)}
      onTaskDeleted={() => { closeDetails(); router.refresh(); }}
      onProjectStatusUpdated={status => setDetails(current => current ? { ...current, project: { ...current.project, status } } : current)} /> : null}
    <Dialog isOpen={Boolean(rework)} title={rework?.sessionId ? timerText("sendBackGroup") : t("reviewSendBack")} closeLabel={timerText("cancel")} onRequestClose={() => { if (!resolving) setRework(null); }} closeDisabled={resolving} className="max-w-md">
      <form className="flex min-h-0 flex-col max-sm:flex-1 sm:overflow-y-auto" onSubmit={event => { event.preventDefault(); if (rework) void resolve(rework, "rework"); }}>
        <div className="min-h-0 space-y-4 overflow-y-auto p-4 max-sm:flex-1 sm:shrink-0 sm:overflow-visible"><p className="text-sm font-medium [overflow-wrap:anywhere]">{rework?.sessionId && rework.rounds[0] ? `${rework.rounds[0].task.project.name} · ${stageNames[`${rework.rounds[0].task.project.id}:${rework.rounds[0].task.stage}`] ?? getStageLabel(rework.rounds[0].task.stage, stages)} · ${timerText("reviewCount", { count: rework.rounds.length })}` : rework?.rounds[0]?.task.title}</p>
        <FormField label={t("reviewFixComment")}><Textarea autoFocus required maxLength={5000} rows={3} value={comment} onChange={event => setComment(event.target.value)} disabled={resolving} className="max-sm:text-base" /></FormField>
        {error ? <p role="alert" className="text-sm text-[var(--ui-danger-text)]">{error}</p> : null}
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-[var(--ui-border)] px-4 py-3 max-sm:[&_button]:min-h-11 sm:border-0 sm:pt-0 sm:pb-4"><Button type="button" size="sm" variant="ghost" disabled={resolving} onClick={() => setRework(null)}>{timerText("cancel")}</Button><Button type="submit" size="sm" disabled={resolving || !comment.trim()}>{t("reviewConfirmRework")}</Button></div>
      </form>
    </Dialog>
  </div>;
}
