"use client";

import { useState } from "react";
import { getAvatarImageUrl, getUserInitials } from "@/lib/user-avatar";
import { cn } from "@/lib/utils";
import styles from "./user-avatar.module.css";

const sizeClassName = {
  sm: "size-8 text-xs",
  md: "size-10 text-sm",
  lg: "size-12 text-sm",
  // Dense task-board and chip contexts intentionally sit below the normal user-avatar baseline.
  board: "size-5 text-[9px]",
  boardCard: "size-7 text-[11px]",
  directoryPortrait: "size-32 text-4xl",
  header: "size-11 text-xs",
  projectList: "size-8 text-xs",
  profile: "size-16 text-base",
} as const;

export type UserAvatarSize = keyof typeof sizeClassName;

type UserAvatarProps = {
  birthday?: boolean;
  className?: string;
  decorative?: boolean;
  imageUrl?: string | null;
  name?: string | null;
  size?: UserAvatarSize;
};

export function UserAvatar({
  birthday = false,
  className,
  decorative = false,
  imageUrl,
  name,
  size = "sm",
}: UserAvatarProps) {
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null);
  const resolvedImageUrl = getAvatarImageUrl(imageUrl);
  const initials = getUserInitials(name);
  const hasImage = Boolean(resolvedImageUrl) && failedImageUrl !== resolvedImageUrl;
  const accessibleName = name?.trim();
  const showHat = birthday && (size === "md" || size === "lg" || size === "profile" || size === "header" || size === "directoryPortrait");
  const face = hasImage ? (
    // Profile image hosts are user-managed and are not restricted to a configured Next Image remote pattern.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      alt=""
      className="size-full object-cover"
      key={resolvedImageUrl}
      onError={() => {
        if (resolvedImageUrl) setFailedImageUrl(resolvedImageUrl);
      }}
      src={resolvedImageUrl}
    />
  ) : initials;

  return (
    <span
      aria-hidden={decorative || undefined}
      aria-label={decorative || !accessibleName ? undefined : accessibleName}
      role={decorative || !accessibleName ? undefined : "img"}
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center rounded-full border border-[var(--ui-border-strong)] bg-[var(--ui-surface-muted)] font-semibold text-[var(--ui-text-secondary)]",
        showHat ? "relative overflow-visible" : "overflow-hidden",
        showHat && size === "header" && styles.birthdayHeader,
        sizeClassName[size],
        className,
      )}
    >
      {showHat ? <>
        <span className="absolute inset-0 grid place-items-center overflow-hidden rounded-[inherit]">{face}</span>
        <span aria-hidden="true" className={styles.birthdayHat} data-birthday-hat={size} />
      </> : face}
    </span>
  );
}
