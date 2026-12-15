"use client";

import { ArrowUpRight, CakeSlice, MapPin, X, ZoomIn } from "lucide-react";
import Link from "next/link";
import { useState, type PointerEvent } from "react";
import { useTranslations } from "next-intl";
import { StudioFlowMark } from "@/components/brand/studioflow-mark";
import { Dialog } from "@/components/ui/dialog";
import { UserAvatar } from "@/components/ui/user-avatar";
import { getAvatarOriginalImageUrl } from "@/lib/user-avatar";
import { StudioMemberLifecycleControls } from "@/components/team/studio-member-lifecycle-controls";
import { Tooltip } from "@/components/ui/tooltip";

type TeamMemberCardProps = {
  avatarUrl: string | null;
  birthDate: string | null;
  birthday: boolean;
  birthdayLabel: string | null;
  fullName: string;
  isActive: boolean;
  isAdmin: boolean;
  canEditProfile: boolean;
  city: string | null;
  cityGeoNamesId: number | null;
  countryCode: string | null;
  editableJobTitle: string | null;
  jobTitle: string | null;
  joinedAt: string | null;
  vacationOpeningDays: number | null;
  vacationOpeningDate: string | null;
  location: string | null;
  removedAt: string | null;
  roleLabel: string;
  systemRole: "admin" | "employee";
  userId: string;
};

let tiltMedia: MediaQueryList | undefined;

function tiltMemberCard(event: PointerEvent<HTMLDivElement>) {
  const slot = event.currentTarget;
  const { uiVersion, motion } = document.documentElement.dataset;
  if (uiVersion !== "atelier" || motion === "off" || event.pointerType !== "mouse") return;
  tiltMedia ??= window.matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)");
  if (!tiltMedia.matches) return;

  // Portaled dialogs can also send React pointer events to the card.
  if (!(event.target instanceof Node) || !slot.contains(event.target)) return;
  // Measure the stationary grid cell so the card's own movement never feeds back into the tilt.
  const { left, top, width, height } = slot.getBoundingClientRect();
  const x = Math.max(-1, Math.min(1, 2 * (event.clientX - left) / width - 1));
  const y = Math.max(-1, Math.min(1, 2 * (event.clientY - top) / height - 1));
  slot.style.setProperty("--member-tilt", `rotateX(${(-y * 5).toFixed(2)}deg) rotateY(${(x * 5).toFixed(2)}deg)`);
}

export function TeamMemberCard({ avatarUrl, birthDate, birthday, birthdayLabel, canEditProfile, city, cityGeoNamesId, countryCode, editableJobTitle, fullName, isActive, isAdmin, jobTitle, joinedAt, vacationOpeningDays, vacationOpeningDate, location, removedAt, roleLabel, systemRole, userId }: TeamMemberCardProps) {
  const t = useTranslations("Team");
  const [isAvatarOpen, setIsAvatarOpen] = useState(false);
  const [hasFailedImage, setHasFailedImage] = useState(false);
  const imageUrl = getAvatarOriginalImageUrl(avatarUrl);
  const canViewAvatar = Boolean(imageUrl) && !hasFailedImage;

  return <div
    data-member-slot
    className="contents"
    onPointerMove={tiltMemberCard}
    onPointerLeave={(event) => event.currentTarget.style.removeProperty("--member-tilt")}
  >
    <article data-member-card className={`relative flex h-full w-full min-w-0 items-start gap-3 rounded-2xl border border-[var(--ui-border)] bg-[var(--ui-surface)] p-3 text-left sm:max-w-[18.75rem] sm:flex-col sm:items-center sm:gap-0 sm:px-4 sm:pb-4 sm:pt-5 sm:text-center ${isActive ? "" : "opacity-75"}`}>
      <StudioFlowMark className="member-mark hidden" />
      {isAdmin ? <StudioMemberLifecycleControls birthDate={birthDate} canEditProfile={canEditProfile} city={city} cityGeoNamesId={cityGeoNamesId} countryCode={countryCode} isFormer={!isActive} jobTitle={editableJobTitle} joinedAt={joinedAt} vacationOpeningDays={vacationOpeningDays} vacationOpeningDate={vacationOpeningDate} name={fullName} systemRole={systemRole} userId={userId} /> : null}
      {canViewAvatar ? <button aria-label={t("viewAvatar", { name: fullName })} className="shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] focus-visible:ring-offset-2" onClick={() => setIsAvatarOpen(true)} type="button">
        <UserAvatar birthday={birthday} className="ring-4 ring-[var(--ui-surface)] transition-opacity hover:opacity-85 max-sm:size-12 max-sm:text-sm" decorative imageUrl={avatarUrl} name={fullName} size="directoryPortrait" />
        <ZoomIn aria-hidden="true" className="member-zoom hidden" />
      </button> : <UserAvatar birthday={birthday} className="ring-4 ring-[var(--ui-surface)] max-sm:size-12 max-sm:text-sm" imageUrl={avatarUrl} name={fullName} size="directoryPortrait" />}
      <div data-member-details className="flex min-w-0 w-full flex-1 flex-col sm:pt-4">
        <h3 className={`min-w-0 text-base font-semibold leading-6 text-[var(--ui-text)] [overflow-wrap:anywhere] sm:truncate sm:text-lg ${isAdmin ? "pr-10 sm:pr-0" : ""}`}>
          <Link href={`/team/${userId}`} className="flex min-h-11 items-center rounded-sm transition-colors hover:text-[var(--ui-action-primary)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] sm:inline sm:min-h-0">
            {fullName}
            <ArrowUpRight aria-hidden="true" className="hidden shrink-0" size={18} />
          </Link>
        </h3>
        {jobTitle ? <p className="break-words text-sm leading-5 text-[var(--ui-text-secondary)] sm:mt-1 sm:truncate">{jobTitle}</p> : <p className="text-sm leading-5 text-[var(--ui-text-subtle)] sm:mt-1">{t("jobTitleUnavailable")}</p>}
        {location ? <p className="mt-1 flex min-w-0 items-start gap-1.5 text-xs leading-5 text-[var(--ui-text-muted)] sm:mt-3 sm:items-center sm:justify-center sm:text-sm"><MapPin aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-[var(--ui-text-subtle)] sm:mt-0" /><Tooltip content={location}><span className="min-w-0 break-words sm:truncate" tabIndex={0}>{location}</span></Tooltip></p> : null}
        {birthdayLabel ? <p className="mt-1 flex items-center gap-1.5 text-xs leading-5 text-[var(--ui-text-muted)] sm:mt-2 sm:justify-center"><span className="sr-only">{t("birthday")}: </span><CakeSlice aria-hidden="true" className="size-3.5 shrink-0 text-[var(--ui-text-subtle)]" /><span>{birthdayLabel}</span></p> : null}
        {!isActive && removedAt ? <p className="mt-1 break-words text-xs text-[var(--ui-text-muted)] sm:mt-2">{t("removedOn", { date: new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(removedAt)) })}</p> : null}
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:mt-auto sm:justify-center sm:gap-y-2 sm:border-t sm:border-[var(--ui-border-subtle)] sm:pt-3">
          <span className="rounded-full bg-[var(--ui-surface-muted)] px-2.5 py-1 font-medium text-[var(--ui-text-secondary)]">{roleLabel}</span>
          <span className={`flex items-center gap-1.5 font-medium ${isActive ? "text-[var(--ui-success-text)]" : "text-[var(--ui-text-muted)]"}`}>
            <span className={`size-1.5 rounded-full ${isActive ? "bg-[var(--ui-success-text)]" : "bg-[var(--ui-text-subtle)]"}`} />
            {isActive ? t("active") : t("former")}
          </span>
        </div>
      </div>
      <Dialog ariaLabel={t("avatar", { name: fullName })} className="member-photo-viewer max-w-[min(92vw,48rem)] border-0 bg-transparent shadow-none sm:h-[min(92dvh,48rem)]" closeLabel={t("closeAvatar")} hideHeader isOpen={isAvatarOpen} onRequestClose={() => setIsAvatarOpen(false)}>
        <div className="relative flex min-h-0 flex-1 items-center justify-center">
          {/* The public Storage URL is not configured for Next Image and remains covered by the existing image-error fallback. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img alt={t("avatar", { name: fullName })} className="max-h-full w-auto max-w-full object-contain" onError={() => { setHasFailedImage(true); setIsAvatarOpen(false); }} src={imageUrl} />
          <button aria-label={t("closeAvatar")} className="absolute right-2 top-2 flex size-10 items-center justify-center rounded-full bg-black/55 text-white transition-colors hover:bg-black/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white" data-dialog-initial-focus onClick={() => setIsAvatarOpen(false)} type="button"><X aria-hidden="true" className="size-5" /></button>
        </div>
      </Dialog>
    </article>
  </div>;
}
