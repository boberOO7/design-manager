import { CakeSlice } from "lucide-react";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { SpaceLogoFull } from "@/components/brand/space-logo-full";
import { UserAvatar } from "@/components/ui/user-avatar";
import type { ActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { getCoworkerBirthdaysToday } from "@/data/queries/birthdays";
import { isBirthdayToday } from "@/lib/birthday-experience";
import { getBirthdayPreviewUserId } from "@/lib/birthday-preview";
import { BirthdayPreviewToggle } from "./birthday-preview-toggle";
import styles from "./birthday.module.css";

export async function BirthdayDashboard({ membership, profile, today }: {
  membership: ActiveStudioMembership;
  profile: { birth_date?: string | null; full_name: string };
  today: string;
}) {
  const [t, coworkers, previewUserId] = await Promise.all([
    getTranslations("Birthday"),
    getCoworkerBirthdaysToday(membership, today),
    getBirthdayPreviewUserId(),
  ]);
  const dev = process.env.NODE_ENV === "development";
  const preview = previewUserId === membership.authenticatedUserId;
  const personal = preview || isBirthdayToday(profile.birth_date, today);
  if (!dev && !personal && !coworkers.length) return null;

  return <div data-dashboard-birthdays className="grid gap-3">
    {dev ? <div data-birthday-dev className="flex justify-end"><BirthdayPreviewToggle enabled={preview} label={t("previewToggle")} /></div> : null}
    {personal ? <section aria-labelledby="dashboard-birthday-title" className={styles.banner}>
      <div className={styles.bannerCopy}>
        <h2 id="dashboard-birthday-title">{t("todayTitle", { name: profile.full_name })}</h2>
        <p>{t("bannerMessage", { studio: membership.studioName })}</p>
      </div>
      <span className={styles.bannerArt} aria-hidden="true">
        {membership.studioName.trim().toUpperCase() === "SPACE" && <SpaceLogoFull className={styles.invitationLogo} />}
      </span>
    </section> : null}
    {coworkers.length ? <section aria-labelledby="dashboard-coworker-birthdays" className={styles.coworkers}>
      <h2 id="dashboard-coworker-birthdays"><CakeSlice size={17} strokeWidth={1.6} aria-hidden="true" />{t("coworkersTitle")}</h2>
      <ul>
        {coworkers.map(({ id, name, avatarUrl }) => <li key={id}>
          <Link href={`/team/${id}`} title={name}>
            <UserAvatar birthday decorative size="md" imageUrl={avatarUrl} name={name} />
            <span>{name}</span>
          </Link>
        </li>)}
      </ul>
    </section> : null}
  </div>;
}
