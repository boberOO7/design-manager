"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { getCurrentStatusDuration } from "@/lib/dashboard";
import { getActiveTaskReview, isTaskInRework } from "@/lib/task-reviews";
import { getActiveCorrection } from "@/lib/task-corrections";
import { cn } from "@/lib/utils";
import type { ProjectTask } from "@/types/tasks";

export function TaskReviewBadge({ task, className }: { task: Pick<ProjectTask, "status" | "review_rounds" | "corrections">; className?: string }) {
  const t = useTranslations("Tasks");
  const correction = getActiveCorrection(task);
  if (correction) return <span data-active-correction className={cn("shrink-0 rounded-full bg-[var(--ui-info-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--ui-info-text)]", className)}>{t(correction.status === "review" ? "correctionClientReview" : correction.status === "internal_review" ? "correctionReview" : "correctionInProgress")}</span>;
  const active = getActiveTaskReview(task);
  const rework = isTaskInRework(task);
  if (!active && !rework) return null;
  return <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", active ? "bg-[var(--ui-info-surface)] text-[var(--ui-info-text)]" : "bg-[var(--ui-surface-muted)] text-[var(--ui-text-secondary)]", className)}>
    {active ? t("reviewRound", { number: active.round_number }) : t("reviewReworkBadge")}
  </span>;
}

export function TaskReviewWaiting({ submittedAt }: { submittedAt: string }) {
  const t = useTranslations("Tasks");
  const [now, setNow] = useState(() => new Date().toISOString());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date().toISOString()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const duration = getCurrentStatusDuration(submittedAt, now);
  if (!duration) return null;
  const label = duration.days === 0 && duration.hours === 0 ? t("statusDurationUnderHour")
    : duration.days === 0 ? t("statusDurationHours", { count: duration.hours })
      : t("statusDurationDaysHours", { days: duration.days, hours: duration.hours });
  return <span className="ui-numeric text-xs text-[var(--ui-text-muted)]">{t("reviewWaiting", { duration: label })}</span>;
}
