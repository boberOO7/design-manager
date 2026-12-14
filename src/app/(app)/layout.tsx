import { getCanonicalRoleTranslationKey } from "@/lib/professional-roles";
import { AccountInterface } from "@/components/layout/interface-preference";
import { AppHeader } from "@/components/layout/app-header";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { getCurrentUserProfile } from "@/data/queries";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { getCrmOverdueLeadFollowUpCount } from "@/data/queries/crm";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { DomainMessages } from "@/i18n/domain-messages";
import { ReviewTimerProvider } from "@/hooks/use-review-timer";
import { getReviewTimerSnapshot } from "@/data/queries/review-timers";
import { PushLifecycle } from "@/components/layout/push-lifecycle";
import { headers } from "next/headers";
import { PROJECTS_PREFETCH_HEADER } from "@/lib/projects-prefetch-request";
import { PageNavigation } from "@/components/layout/page-navigation";
import { BirthdayDayRefresh, BirthdayGreeting } from "@/components/birthday/birthday-visit";
import { getBirthdayGreetingOccurrence } from "@/lib/birthday-experience";
import { getBirthdayPreviewUserId } from "@/lib/birthday-preview";
import { addCalendarDays, zonedWallTimeToIso } from "@/lib/calendar";
import { getKyivDateOnly } from "@/lib/validation/project";

export const dynamic = "force-dynamic";

// Temporary single-account Atelier preview. Keep the account ID on the server.
const atelierPreviewUserId = "206cf078-654e-4c37-8596-820a37707f98";

export async function generateMetadata(): Promise<Metadata> {
  const access = await resolveActiveStudioMembership();
  const studio = access.status === "ACTIVE_STUDIO" ? access.membership : null;
  const productTitle = "StudioFlow";

  return {
    title: studio
      ? { default: productTitle, template: `%s · ${studio.studioName} · ${productTitle}` }
      : { default: productTitle, template: `%s · ${productTitle}` },
  };
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const projectsPrefetch = (await headers()).get(PROJECTS_PREFETCH_HEADER) === "1";
  const [t, access, roles] = await Promise.all([getTranslations("Common"), resolveActiveStudioMembership(), getTranslations("Roles")]);

  if (access.status === "UNAUTHENTICATED" || access.status === "AUTH_ERROR") {
    redirect("/login");
  }

  if (access.status === "NO_ACTIVE_STUDIO") {
    redirect("/access-unavailable");
  }

  if (access.status === "MULTIPLE_ACTIVE_STUDIOS") {
    throw new Error("Authenticated user has multiple active studio memberships.");
  }

  const studio = access.membership;
  const [profile, crmAttentionCount, reviewTimer, birthdayPreviewUserId] = await Promise.all([
    getCurrentUserProfile(),
    studio.system_role === "admin" ? getCrmOverdueLeadFollowUpCount() : Promise.resolve(0),
    // Timer synchronization can enqueue labor writes; speculative Projects reads must not run it.
    projectsPrefetch ? Promise.resolve(null) : getReviewTimerSnapshot().catch(() => null),
    getBirthdayPreviewUserId(),
  ]);
  if (!profile) throw new Error("Authenticated user with active studio membership is missing a Profile.");
  const roleKey = getCanonicalRoleTranslationKey(profile.job_title);
  const today = getKyivDateOnly();
  const birthdayOccurrence = getBirthdayGreetingOccurrence(profile.birth_date, today);
  const birthdayPreview = birthdayPreviewUserId === profile.id;
  const nextMidnight = Date.parse(zonedWallTimeToIso(`${addCalendarDays(today, 1)}T00:00`));

  return (
    <DomainMessages scope="shell">
    <AccountInterface userId={studio.authenticatedUserId} allowAtelier={studio.authenticatedUserId === atelierPreviewUserId}>
    <PushLifecycle key={studio.authenticatedUserId} userId={studio.authenticatedUserId} />
    <BirthdayDayRefresh nextMidnight={nextMidnight} />
    <ReviewTimerProvider key={`${studio.studio_id}:${studio.authenticatedUserId}`} initialSnapshot={reviewTimer}>
    <div data-app-shell data-studio-admin={studio.system_role === "admin" || undefined} className="flex min-h-screen bg-[var(--ui-page)] text-[var(--ui-text)] lg:h-dvh lg:overflow-hidden">
      <a href="#main-content" className="sr-only z-[60] rounded-[var(--ui-radius-control)] bg-[var(--ui-action-primary)] px-4 py-3 text-sm font-semibold text-[var(--ui-action-primary-text)] focus:not-sr-only focus:fixed focus:left-4 focus:top-4">{t("skipToContent")}</a>
      {birthdayOccurrence || birthdayPreview ? <BirthdayGreeting key={`${studio.studio_id}:${profile.id}:${birthdayPreview ? "preview" : birthdayOccurrence}`} name={profile.full_name} preview={birthdayPreview} studioName={studio.studioName} studioId={studio.studio_id} userId={profile.id} /> : null}
      <AppSidebar account={{ name: profile.full_name, role: roleKey ? roles(roleKey) : profile.job_title, avatar: profile.avatar_url ?? null, href: `/team/${profile.id}`, birthday: birthdayPreview || birthdayOccurrence === today }} crmAttentionCount={crmAttentionCount} leaderboardVisibleToEmployees={studio.leaderboardVisibleToEmployees} systemRole={studio.system_role} />
      <div data-app-canvas className="flex min-w-0 flex-1 flex-col lg:min-h-0">
        <AppHeader birthday={birthdayPreview || birthdayOccurrence === today} crmAttentionCount={crmAttentionCount} joinedAt={studio.joined_at} leaderboardVisibleToEmployees={studio.leaderboardVisibleToEmployees} profile={profile} systemRole={studio.system_role} />
        <PageNavigation>{children}</PageNavigation>
      </div>
    </div>
    </ReviewTimerProvider>
    </AccountInterface>
    </DomainMessages>
  );
}
