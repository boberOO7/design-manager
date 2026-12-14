"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { UserAvatar } from "@/components/ui/user-avatar";
import type { ProductivityLeaderboardEntry, ProductivityProjectContribution } from "@/lib/productivity";

type RankedEntry = ProductivityLeaderboardEntry & { bonusPercent: number };

export function LeaderboardRanking({ entries, contributions, locale, monthlyBonusesApply, stageLabels }: {
  entries: RankedEntry[];
  contributions: Record<string, ProductivityProjectContribution[]>;
  locale: string;
  monthlyBonusesApply: boolean;
  stageLabels: Record<string, string>;
}) {
  const t = useTranslations("Leaderboard");
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);
  const formatArea = (value: number) => `${value.toLocaleString(locale, { maximumFractionDigits: 2 })} ${t("areaUnit")}`;
  const formatDate = (value: string) => new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Kyiv" }).format(new Date(value));

  return <ol data-leaderboard-list className="divide-y divide-[var(--ui-border)]">{entries.map((entry) => {
    const expanded = expandedUserId === entry.user_id;
    const groups = contributions[entry.user_id] ?? [];
    const panelId = `leaderboard-contributions-${entry.user_id}`;
    const toggle = () => setExpandedUserId(expanded ? null : entry.user_id);
    const areaButton = <button data-leaderboard-area type="button" aria-expanded={expanded} aria-controls={panelId} aria-label={t("contributionsFor", { name: entry.full_name, area: formatArea(entry.completed_area_m2) })} onClick={toggle} className="ui-numeric -mx-2 -my-2 inline-flex min-h-11 cursor-pointer whitespace-nowrap sm:min-h-9 items-center justify-end gap-1 rounded-[var(--ui-radius-control)] border border-transparent bg-transparent px-2 py-2 text-right text-sm font-medium text-[var(--ui-text)] transition-colors hover:bg-[var(--ui-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] focus-visible:ring-offset-2 motion-reduce:transition-none">{formatArea(entry.completed_area_m2)}<ChevronDown aria-hidden="true" className={`size-3.5 text-[var(--ui-text-muted)] transition-transform duration-200 motion-reduce:transition-none ${expanded ? "rotate-180" : ""}`} /></button>;
    const bonus = monthlyBonusesApply && entry.bonusPercent > 0
      ? <span className="inline-flex whitespace-nowrap rounded-full border border-[var(--ui-violet-border)] bg-[var(--ui-violet-surface)] px-2 py-1 text-xs font-semibold tabular-nums text-[var(--ui-violet-text)]">{t("bonus", { bonus: entry.bonusPercent })}</span>
      : null;
    return <li key={entry.user_id}>
      <div data-leaderboard-entry className={`grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 sm:gap-y-3 px-4 py-3.5 sm:px-5 ${monthlyBonusesApply ? "sm:grid-cols-[3rem_minmax(0,1fr)_8rem_5.5rem_5.5rem]" : "sm:grid-cols-[3rem_minmax(0,1fr)_8rem_5.5rem]"}`}>
        <p data-leaderboard-rank data-rank={entry.rank} className={`ui-numeric text-sm font-semibold ${entry.bonusPercent > 0 ? "text-[var(--ui-text)]" : "text-[var(--ui-text-muted)]"}`}>#{entry.rank}</p>
        <div className="flex min-w-0 items-center gap-2"><UserAvatar imageUrl={entry.avatar_url} name={entry.full_name} size="boardCard" decorative /><div className="min-w-0"><p className="font-medium text-[var(--ui-text)] max-sm:[overflow-wrap:anywhere] sm:truncate">{entry.full_name}</p><p className="text-sm text-[var(--ui-text-secondary)] max-sm:[overflow-wrap:anywhere] sm:truncate">{entry.job_title}</p></div></div>
        <div className="hidden justify-self-end sm:block">{areaButton}</div>
        <p className="hidden text-right text-sm ui-numeric text-[var(--ui-text-secondary)] sm:block">{t("tasks", { count: entry.completed_tasks })}</p>
        {monthlyBonusesApply ? <div className="hidden justify-self-end sm:block">{bonus ?? <span className="text-xs text-[var(--ui-text-muted)]">—</span>}</div> : null}
        <div className="col-start-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-xs text-[var(--ui-text-secondary)] sm:hidden">{areaButton}<span className="ui-numeric whitespace-nowrap">{t("tasks", { count: entry.completed_tasks })}</span>{bonus}</div>
      </div>
      <div data-leaderboard-contributions id={panelId} aria-hidden={!expanded} inert={!expanded} className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${expanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}>
        <div className="overflow-hidden"><div className="max-h-[calc(min(28rem,55vh)_+_25px)] overscroll-y-contain overflow-y-auto border-t border-[var(--ui-border)] bg-[var(--ui-surface-subtle)]">
          <div className="px-4 py-3 sm:px-5">{groups.length ? <div className="space-y-2">{groups.map((group) => <section key={group.project_id} aria-label={group.project_name ?? t("unavailableProject")}>
            <h3 className="flex items-center justify-between gap-3 max-sm:flex-wrap max-sm:gap-y-1 sm:sticky sm:top-0 sm:z-10 rounded-[var(--ui-radius-control)] bg-[var(--ui-surface-muted)] px-3 py-2 text-xs font-semibold text-[var(--ui-text-secondary)]"><span className="min-w-0 max-sm:w-full [overflow-wrap:anywhere] sm:truncate">{group.project_name ?? t("unavailableProject")}</span><span className="ui-numeric shrink-0 text-[var(--ui-text)]">{formatArea(group.completed_area_m2)}</span></h3>
            <ul className="px-1 py-1">{group.records.map((record) => <li key={record.id} className="grid gap-1 px-2 py-1.5 text-sm sm:flex sm:items-start sm:justify-between sm:gap-4"><div className="min-w-0"><p className="text-[var(--ui-text-secondary)] [overflow-wrap:anywhere]">{record.source_type === "project_fallback" ? t("projectCredit") : record.task_title ?? t("unavailableTask")}</p><p className="mt-0.5 text-xs text-[var(--ui-text-muted)]">{record.task_stage ? `${stageLabels[`${group.project_id}:${record.task_stage}`] ?? stageLabels[record.task_stage] ?? ""} · ` : ""}{formatDate(record.completed_at)}</p></div><span className="ui-numeric shrink-0 font-medium text-[var(--ui-text)]">+{formatArea(record.credited_area_m2)}</span></li>)}</ul>
          </section>)}</div> : <p className="text-sm text-[var(--ui-text-muted)]">{t("noAreaContributions")}</p>}</div>
        </div></div>
      </div>
    </li>;
  })}</ol>;
}
