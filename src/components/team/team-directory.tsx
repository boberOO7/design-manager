"use client";

import { useInterfaceVersion } from "@/components/layout/interface-preference";
import { PageHeader } from "@/components/shared/page-header";
import { TeamMemberCard } from "@/components/team/team-member-card";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

type Member = { avatar_url: string | null; birth_date: string | null; birthday: boolean; birthdayLabel: string | null; city: string | null; city_geonames_id: number | null; country_code: string | null; editableJobTitle: string | null; full_name: string; id: string; is_active: boolean; jobTitle: string | null; joined_at: string | null; vacation_opening_days: number | null; vacation_opening_date: string | null; location: string | null; removed_at: string | null; roleLabel: string; systemRole: "admin" | "employee" };
export function TeamDirectory({ currentUserId, invite, isAdmin, members }: { currentUserId: string | null; invite: ReactNode; isAdmin: boolean; members: Member[] }) {
  const t = useTranslations("Team");
  const atelier = useInterfaceVersion() === "atelier";
  const [mode, setMode] = useState<"active" | "former">("active");
  const visible = members.filter((member) => mode === "active" ? member.is_active : !member.is_active);
  const activeCount = mode === "active" ? visible.length : members.length - visible.length;

  return <>
    <PageHeader title={t("title")} description={t(atelier && mode === "former" ? "formerDescription" : "description")} />
    {!atelier && invite}
    <section aria-labelledby="team-directory-heading">
      <div data-team-toolbar className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="team-directory-heading" className="text-lg font-semibold text-[var(--ui-text)]">{t("directory")}</h2>
          <p className="text-sm text-[var(--ui-text-muted)]">{mode === "active" ? t("memberCount", { count: visible.length }) : t("formerMemberCount", { count: visible.length })}</p>
        </div>
        {isAdmin ? <SegmentedControl
          className="team-directory-switch"
          ariaLabel={t("directoryMode")}
          items={[
            { value: "active", label: <>{t("activeDirectory")}{atelier && <span className="ui-numeric">{activeCount}</span>}</> },
            { value: "former", label: <>{t("formerDirectory")}{atelier && <span className="ui-numeric">{members.length - activeCount}</span>}</> },
          ]}
          onValueChange={setMode}
          value={mode}
        /> : null}
        {atelier && invite}
      </div>
      {visible.length === 0 ? <div className="rounded-2xl border border-dashed border-[var(--ui-border-strong)] bg-[var(--ui-surface-subtle)] p-8 text-center"><p className="font-medium text-[var(--ui-text)]">{mode === "active" ? t("noMembers") : t("noFormerMembers")}</p><p className="mt-1 text-sm text-[var(--ui-text-muted)]">{mode === "active" ? t("noMembersDescription") : t("noFormerMembersDescription")}</p></div> : <div data-member-directory className="grid grid-cols-1 justify-items-start gap-2 sm:grid-cols-[repeat(auto-fill,minmax(16.25rem,18.75rem))] sm:gap-4">{visible.map((member) => <TeamMemberCard avatarUrl={member.avatar_url} birthDate={member.birth_date} birthday={member.birthday} birthdayLabel={member.birthdayLabel} canEditProfile={isAdmin && member.is_active && member.id !== currentUserId} city={member.city} cityGeoNamesId={member.city_geonames_id} countryCode={member.country_code} editableJobTitle={member.editableJobTitle} fullName={member.full_name} isActive={member.is_active} isAdmin={isAdmin} jobTitle={member.jobTitle} joinedAt={member.joined_at} vacationOpeningDays={member.vacation_opening_days} vacationOpeningDate={member.vacation_opening_date} key={member.id} location={member.location} removedAt={member.removed_at} roleLabel={member.roleLabel} systemRole={member.systemRole} userId={member.id} />)}</div>}
    </section>
  </>;
}
