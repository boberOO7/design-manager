import { getMyTaskStageNames } from "@/data/queries/tasks";
import { PageHeader } from "@/components/shared/page-header";
import { getCurrentUserProfile, getLeaderboardOverviewData } from "@/data/queries";
import { getKyivPeriodLabel, getKyivPeriodRangeLabel, getLeaderboardMonthRange, getLeaderboardTotals, hasQualifyingProductivity, parseLeaderboardMonthRange, resolveLeaderboardPeriod, type ProductivityLeaderboardEntry } from "@/lib/productivity";
import { getLeaderboardEntryBonusPercent, hasLeaderboardBonuses, type LeaderboardBonusConfig } from "@/lib/leaderboard-bonus-rules";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { getCanonicalRoleTranslationKey } from "@/lib/professional-roles";
import { UserAvatar } from "@/components/ui/user-avatar";
import { LeaderboardPeriodSwitcher } from "@/components/leaderboard/leaderboard-period-switcher";
import { LeaderboardBonusMenu } from "@/components/leaderboard/leaderboard-bonus-menu";
import { LeaderboardRanking } from "@/components/leaderboard/leaderboard-ranking";
import { getActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { canAccessLeaderboard } from "@/lib/leaderboard-access";
import { getStudioProductivityStagePercent } from "@/data/queries/productivity-settings";
import { redirect } from "next/navigation";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Leaderboard");
  return { title: t("productivity") };
}

export default async function LeaderboardPage({ searchParams }: { searchParams: Promise<{ period?: string | string[]; from?: string | string[]; through?: string | string[] }> }) {
  const params = await searchParams;
  const referenceTime = new Date();
  const period = resolveLeaderboardPeriod(params, referenceTime);
  const periodMode = typeof period === "string" ? period : "custom";
  const initialRange = parseLeaderboardMonthRange(params.from, params.through) ?? getLeaderboardMonthRange(period, referenceTime);
  const [t, roles, stages, locale, profile, membership] = await Promise.all([
    getTranslations("Leaderboard"),
    getTranslations("Roles"),
    getTranslations("TaskStages"),
    getLocale(),
    getCurrentUserProfile(),
    getActiveStudioMembership(),
  ]);

  if (!profile) {
    return (
      <div data-leaderboard-page className="space-y-6">
        <PageHeader title={t("title")} description={t("loginDescription")} />
        <div className="rounded-xl border border-[var(--ui-border)] bg-[var(--ui-surface-subtle)] p-6 text-center">
          <p className="text-sm text-[var(--ui-text-secondary)]">{t("loginRequired")}</p>
        </div>
      </div>
    );
  }

  if (!membership || !canAccessLeaderboard({ systemRole: membership.system_role, leaderboardVisibleToEmployees: membership.leaderboardVisibleToEmployees })) {
    redirect("/dashboard");
  }

  let overview;
  let stageOnePercent: number;
  try {
    [overview, stageOnePercent] = await Promise.all([getLeaderboardOverviewData(period), getStudioProductivityStagePercent(membership.studio_id)]);
  } catch (error) {
    console.error("Unable to load leaderboard overview", error);
    return (
      <div data-leaderboard-page className="space-y-6">
        <PageHeader title={t("productivity")} description={t("loadDescription")} />
        <div role="alert" className="rounded-xl border border-[var(--ui-danger-border)] bg-[var(--ui-danger-surface)] p-5 text-sm text-[var(--ui-danger-text)]">{t("loadFailed")}</div>
      </div>
    );
  }

  overview = {
    ...overview,
    current: overview.current.map((entry) => { const roleKey = getCanonicalRoleTranslationKey(entry.job_title); return roleKey ? { ...entry, job_title: roles(roleKey) } : entry; }),
    previous: overview.previous.map((entry) => { const roleKey = getCanonicalRoleTranslationKey(entry.job_title); return roleKey ? { ...entry, job_title: roles(roleKey) } : entry; }),
  };

  const currentLeader = overview.current.find(hasQualifyingProductivity) ?? null;
  const previousLeader = overview.previous.find(hasQualifyingProductivity) ?? null;
  const totals = getLeaderboardTotals(overview.current);
  const periodLabel = getKyivPeriodLabel(period, locale, referenceTime);
  const previousPeriodLabel = getKyivPeriodLabel(period, locale, referenceTime, -1);
  const periodRange = getKyivPeriodRangeLabel(period, locale, referenceTime);
  const monthlyBonusesApply = period === "month" && hasLeaderboardBonuses(overview.bonusConfig) && overview.current.some(hasQualifyingProductivity);
  const formatBonusRules = overview.bonusConfig.rules.map((rule) => t("bonusRule", { place: rule.place, bonus: rule.bonusPercent })).join(" · ");
  const rankedEntries = overview.current.map((entry) => ({
    ...entry,
    bonusPercent: getLeaderboardEntryBonusPercent({ rank: entry.rank, completedAreaM2: entry.completed_area_m2, completedTasks: entry.completed_tasks }, overview.bonusConfig),
  }));
  const stageLabels: Record<string, string> = { stage_1: stages("stage_1"), stage_2: stages("stage_2"), stage_3: stages("stage_3"), stage_4: stages("stage_4") };
  const projectIds = [...new Set(Object.values(overview.contributions).flatMap((projects) => projects.map((project) => project.project_id)))];
  if (projectIds.length) {
    const names = await getMyTaskStageNames(projectIds);
    for (const [key, name] of Object.entries(names)) {
      const stage = key.slice(key.indexOf(":") + 1);
      stageLabels[key] = name;
      if (stage.startsWith("custom_")) stageLabels[stage] = name;
    }
  }


  return (
    <div data-leaderboard-page className="mx-auto w-full max-w-5xl space-y-5">
      <PageHeader className="flex-col items-start sm:flex-row sm:items-center [&>div:last-child]:max-w-full" title={t("productivity")} description={t("description", { period: periodMode === "custom" ? periodLabel : t(periodMode) })} descriptionClassName="min-h-10" action={<div data-leaderboard-period-controls className="flex flex-wrap items-start gap-1 sm:justify-end"><LeaderboardPeriodSwitcher period={period} initialRange={initialRange} locale={locale} />{membership.system_role === "admin" ? <LeaderboardBonusMenu stageOnePercent={stageOnePercent} studioId={membership.studio_id} bonusConfig={overview.bonusConfig} leaderboardVisibleToEmployees={membership.leaderboardVisibleToEmployees} /> : null}</div>} />
      <section data-leaderboard-overview className="grid grid-cols-1 overflow-hidden rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)] bg-[var(--ui-surface)] shadow-[var(--ui-shadow-panel)] md:grid-cols-[minmax(0,1.25fr)_minmax(15rem,0.75fr)]">
        <div data-leaderboard-current className="min-w-0 p-5 sm:p-6">
          <p className="text-xs font-semibold uppercase tracking-[0.1em] text-[var(--ui-text-muted)]">{periodMode === "custom" ? t("customLeader") : t("currentLeader", { period: t(periodMode) })}</p>
          <p className="mt-1 text-xs text-[var(--ui-text-muted)]">{periodRange}</p>
          {currentLeader ? <><div className="mt-3 flex items-start justify-between gap-4"><div className="flex min-w-0 items-center gap-3"><UserAvatar imageUrl={currentLeader.avatar_url} name={currentLeader.full_name} size="lg" /><div className="min-w-0"><h2 className="text-2xl font-semibold tracking-tight text-[var(--ui-text)] max-sm:text-xl max-sm:[overflow-wrap:anywhere] sm:truncate">{currentLeader.full_name}</h2><p className="mt-1 text-sm text-[var(--ui-text-secondary)] max-sm:[overflow-wrap:anywhere] sm:truncate">{currentLeader.job_title}</p></div></div>{monthlyBonusesApply ? <span className="hidden sm:contents"><BonusBadge config={overview.bonusConfig} entry={currentLeader} t={t} /></span> : null}</div><div className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-sm text-[var(--ui-text-secondary)]"><span><strong className="ui-numeric font-semibold text-[var(--ui-text)]">{formatArea(currentLeader.completed_area_m2, locale, t("areaUnit"))}</strong> {t("completed")}</span><span>{t("tasks", { count: currentLeader.completed_tasks })}</span>{monthlyBonusesApply ? <span className="contents sm:hidden"><BonusBadge config={overview.bonusConfig} entry={currentLeader} t={t} /></span> : null}{overview.current.filter((entry) => entry.rank === 1).length > 1 ? <span>{t("sharedLead")}</span> : null}</div></> : <div className="mt-3"><h2 className="text-lg font-semibold text-[var(--ui-text)]">{t("noLeader")}</h2><p className="mt-1 text-sm leading-6 text-[var(--ui-text-secondary)]">{periodMode === "custom" ? t("noPrevious", { period: periodLabel }) : t("noLeaderDescription", { period: t(periodMode) })}</p></div>}
        </div>
        <div data-leaderboard-previous className="min-w-0 border-t border-[var(--ui-border)] bg-[var(--ui-surface-muted)] p-5 md:border-l md:border-t-0 sm:p-6"><p className="text-xs font-semibold uppercase tracking-[0.1em] text-[var(--ui-text-muted)]">{t("previousPeriod", { period: previousPeriodLabel })}</p>{previousLeader ? <div className="mt-3"><p className="font-semibold text-[var(--ui-text)] max-sm:[overflow-wrap:anywhere] sm:truncate">{previousLeader.full_name}</p><p className="mt-1 text-sm text-[var(--ui-text-secondary)] max-sm:[overflow-wrap:anywhere] sm:truncate">{previousLeader.job_title}</p><p className="mt-4 text-sm text-[var(--ui-text-secondary)]"><span className="ui-numeric font-semibold text-[var(--ui-text)]">{formatArea(previousLeader.completed_area_m2, locale, t("areaUnit"))}</span> {t("completed")}</p>{overview.previous.filter((entry) => entry.rank === 1).length > 1 ? <p className="mt-1 text-xs text-[var(--ui-text-muted)]">{t("sharedPreviousLead")}</p> : null}</div> : <p className="mt-3 text-sm leading-6 text-[var(--ui-text-secondary)]">{t("noPrevious", { period: previousPeriodLabel })}</p>}</div>
      </section>
      <section data-leaderboard-ranking aria-labelledby="period-ranking-heading" className="overflow-hidden rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)] bg-[var(--ui-surface)] shadow-[var(--ui-shadow-panel)]">
        <div className="flex flex-col gap-3 border-b border-[var(--ui-border)] px-5 py-4 sm:flex-row sm:items-end sm:justify-between"><div><h2 id="period-ranking-heading" className="font-semibold text-[var(--ui-text)]">{t("ranking", { period: periodLabel })}</h2><p className="mt-1 text-sm text-[var(--ui-text-secondary)]">{overview.current.length ? t("contributorsSummary", { count: overview.current.length, area: formatArea(totals.completed_area_m2, locale, t("areaUnit")) }) : t("noCompleted")}</p></div>{monthlyBonusesApply && overview.current.length ? <p className="text-xs leading-5 text-[var(--ui-text-muted)]">{t("bonusRanks", { rules: formatBonusRules })}</p> : null}</div>
        {overview.current.length === 0 ? <div className="px-5 py-10 text-center"><p className="font-medium text-[var(--ui-text)]">{periodMode === "custom" ? t("noPrevious", { period: periodLabel }) : t("noCompletedPeriod", { period: t(periodMode) })}</p><p className="mt-1 text-sm text-[var(--ui-text-secondary)]">{t("noCompletedPeriodDescription")}</p></div> : <LeaderboardRanking key={periodMode === "custom" ? `${initialRange.from}:${initialRange.through}` : periodMode} entries={rankedEntries} contributions={overview.contributions} locale={locale} monthlyBonusesApply={monthlyBonusesApply} stageLabels={stageLabels} />}
      </section>
    </div>
  );
}

function BonusBadge({ compact = false, config, entry, t }: { compact?: boolean; config: LeaderboardBonusConfig; entry: ProductivityLeaderboardEntry; t: Awaited<ReturnType<typeof getTranslations>> }) {
  const bonus = getLeaderboardEntryBonusPercent({ rank: entry.rank, completedAreaM2: entry.completed_area_m2, completedTasks: entry.completed_tasks }, config);
  if (bonus === 0) return compact ? <span className="text-xs text-[var(--ui-text-muted)]">—</span> : null;
  return <span className="inline-flex rounded-full border border-[var(--ui-violet-border)] bg-[var(--ui-violet-surface)] px-2 py-1 text-xs font-semibold tabular-nums text-[var(--ui-violet-text)]">{t("bonus", { bonus })}</span>;
}

function formatArea(value: number, locale: string, unit: string) {
  return `${value.toLocaleString(locale, { maximumFractionDigits: 2 })} ${unit}`;
}
