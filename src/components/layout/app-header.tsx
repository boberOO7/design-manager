import { Bell } from "lucide-react";
import { NavigationLink as Link } from "@/components/shared/navigation-link";
import { UserAvatar } from "@/components/ui/user-avatar";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { NotificationBell } from "@/components/layout/notification-bell";
import { MobileNavigation } from "@/components/layout/mobile-navigation";
import { AppearancePopover } from "./appearance-settings";
import { AtelierHeading } from "./atelier-heading";
import { ThemeSwitch } from "@/components/layout/theme-switch";
import { ProfileAvatarEditor } from "@/components/layout/profile-avatar-editor";
import { WorkLogTrigger } from "@/components/work-log/work-log-trigger";
import { ActiveReviewTimer } from "@/components/layout/active-review-timer";
import { getTranslations } from "next-intl/server";
import { getNotificationData } from "@/data/queries/notifications";
import { getCanonicalRoleTranslationKey } from "@/lib/professional-roles";
import type { Profile, SystemRole } from "@/types";

export async function AppHeader({ birthday, crmAttentionCount, joinedAt, leaderboardVisibleToEmployees, profile, systemRole }: { birthday?: boolean; crmAttentionCount: number; joinedAt: string | null; leaderboardVisibleToEmployees: boolean; profile: Profile | null; systemRole: SystemRole }) {
  const [t, roles] = await Promise.all([
    getTranslations("Account"),
    getTranslations("Roles"),
  ]);
  if (!profile) {
    return (
      <header className="flex min-h-16 shrink-0 items-center justify-between gap-2 border-b border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-2 lg:h-[var(--ui-shell-header-height)] lg:gap-0 lg:px-8 lg:py-0">
        <div className="flex min-w-0 items-center gap-3">
          <MobileNavigation crmAttentionCount={crmAttentionCount} leaderboardVisibleToEmployees={leaderboardVisibleToEmployees} systemRole={systemRole} />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-[var(--ui-text)]">{t("guest")}</p>
            <p className="truncate text-xs text-[var(--ui-text-muted)]">{t("pleaseLogIn")}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <div className="hidden lg:contents"><AppearancePopover /><ThemeSwitch /></div>
          <div className="inline-flex size-11 items-center justify-center rounded-[var(--ui-radius-control)] border border-[var(--ui-border-strong)] bg-[var(--ui-surface)] text-[var(--ui-text-secondary)]" aria-label={t("notificationsUnavailable")}>
            <Bell size={16} />
          </div>
          <div data-header-signout className="hidden lg:contents"><SignOutButton /></div>
        </div>
      </header>
    );
  }

  const notifications = await getNotificationData();
  const roleKey = getCanonicalRoleTranslationKey(profile.job_title);
  const roleLabel = roleKey ? roles(roleKey) : profile.job_title;

  return (
    <header data-application-header className="group/header relative flex min-h-16 shrink-0 flex-wrap items-center justify-between border-b border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-2 lg:h-[var(--ui-shell-header-height)] lg:flex-nowrap lg:px-8 lg:py-0">
      <div data-header-identity className="flex min-w-0 flex-1 items-center gap-2 lg:flex-initial lg:gap-3">
        <MobileNavigation account={{ fullName: profile.full_name, roleLabel, href: `/team/${profile.id}` }} crmAttentionCount={crmAttentionCount} leaderboardVisibleToEmployees={leaderboardVisibleToEmployees} systemRole={systemRole} />
        <AtelierHeading />
        <Link data-header-profile href={`/team/${profile.id}`} aria-label={t("viewProfile")} title={`${profile.full_name} · ${roleLabel}`} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-[var(--ui-radius-control)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] focus-visible:ring-offset-2 lg:flex-initial lg:gap-3">
          <UserAvatar birthday={birthday} imageUrl={profile.avatar_url} name={profile.full_name} size="header" decorative />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-[var(--ui-text)]">{profile.full_name}</p>
            <p className="truncate text-xs text-[var(--ui-text-muted)]">{roleLabel}</p>
          </div>
        </Link>
        <ProfileAvatarEditor
          mode="callback"
          avatarUrl={profile.avatar_url}
          birthDate={profile.birth_date}
          city={profile.city}
          cityGeoNamesId={profile.city_geonames_id}
          countryCode={profile.country_code}
          fullName={profile.full_name}
          joinedAt={joinedAt}
          notificationPopupsEnabled={profile.notification_popups_enabled}
          notificationSoundEnabled={profile.notification_sound_enabled}
          systemRole={systemRole}
          userId={profile.id}
        />
      </div>
      <div data-header-review-controls className="ml-2 flex shrink-0 items-center justify-end gap-2 lg:ml-3 lg:min-w-0 lg:flex-1">
        <div data-header-main-controls className="flex shrink-0 items-center gap-2">
          <WorkLogTrigger />
          <div className="hidden lg:contents"><AppearancePopover /><ThemeSwitch /></div>
          <NotificationBell initialData={notifications} popupsEnabled={profile.notification_popups_enabled} soundEnabled={profile.notification_sound_enabled} userId={profile.id} />
          <div data-header-signout className="hidden lg:contents"><SignOutButton /></div>
        </div>
      </div>
      <ActiveReviewTimer />
    </header>
  );
}
