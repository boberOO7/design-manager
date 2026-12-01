"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { preload } from "react-dom";
import { claimBirthdayGreeting } from "@/app/(app)/birthday-actions";
import { SpaceLogoFull } from "@/components/brand/space-logo-full";
import { BirthdayConfetti } from "./birthday-confetti";
import styles from "./birthday.module.css";

const greetingDuration = 12_000;

export function BirthdayDayRefresh({ nextMidnight }: { nextMidnight: number }) {
  const router = useRouter();

  useEffect(() => {
    let refreshed = false;
    function checkDate() {
      if (!refreshed && document.visibilityState === "visible" && Date.now() >= nextMidnight) {
        refreshed = true;
        router.refresh();
      }
    }

    const timer = window.setTimeout(checkDate, Math.max(0, nextMidnight - Date.now()));
    document.addEventListener("visibilitychange", checkDate);
    window.addEventListener("pageshow", checkDate);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", checkDate);
      window.removeEventListener("pageshow", checkDate);
    };
  }, [nextMidnight, router]);

  return null;
}

type Occasion = NonNullable<Awaited<ReturnType<typeof claimBirthdayGreeting>>>;

export function BirthdayGreeting({ name, preview = false, studioName, studioId, userId }: {
  name: string;
  preview?: boolean;
  studioName: string;
  studioId: string;
  userId: string;
}) {
  const t = useTranslations("Birthday");
  const headingId = useId();
  const announcement = useRef<HTMLDivElement>(null);
  const pendingClaim = useRef<ReturnType<typeof claimBirthdayGreeting> | null>(null);
  const presented = useRef(false);
  const [occasion, setOccasion] = useState<Occasion | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [confetti, setConfetti] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const stopConfetti = useCallback(() => setConfetti(false), []);

  useEffect(() => {
    let active = true;
    function present() {
      if (document.visibilityState !== "visible") return;
      pendingClaim.current ??= preview
        ? Promise.resolve<Occasion>("today")
        : claimBirthdayGreeting(userId, studioId).catch(() => {
          pendingClaim.current = null;
          return null;
        });
      void pendingClaim.current.then((result) => {
        if (!active || !result || document.visibilityState !== "visible") return;
        if (presented.current) return;
        presented.current = true;
        const animate = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        setOccasion(result);
        setConfetti(animate);
      });
    }

    present();
    document.addEventListener("visibilitychange", present);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", present);
    };
  }, [preview, studioId, userId]);

  useEffect(() => {
    if (!occasion || dismissed || hovered || focused) return;

    let timer: number | undefined;
    function scheduleDismissal() {
      window.clearTimeout(timer);
      if (!document.hidden) timer = window.setTimeout(() => setDismissed(true), greetingDuration);
    }

    scheduleDismissal();
    document.addEventListener("visibilitychange", scheduleDismissal);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", scheduleDismissal);
    };
  }, [occasion, dismissed, hovered, focused]);

  const title = occasion ? t(occasion === "today" ? "todayTitle" : "belatedTitle", { name }) : "";
  const message = occasion ? t(occasion === "today" ? "todayMessage" : "belatedMessage") : "";
  const signature = t("signature", { studio: studioName });
  if (occasion) {
    preload("/birthday/studio-cake.webp", { as: "image" });
    preload("/fonts/unbounded/Unbounded-Medium.woff2", { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
  }

  function dismiss() {
    if (announcement.current?.contains(document.activeElement)) {
      document.getElementById("main-content")?.focus({ preventScroll: true });
    }
    setDismissed(true);
    setConfetti(false);
  }

  return <div className="contents" ref={announcement}>
    <span role="status" className="sr-only">{occasion && !dismissed ? `${title} ${message} ${signature}` : ""}</span>
    {confetti ? <BirthdayConfetti onEnd={stopConfetti} /> : null}
    {occasion ? <div className={styles.greetingLayer}>
      <section aria-labelledby={headingId} className={styles.greeting} data-dismissed={dismissed || undefined} inert={dismissed}
        onPointerEnter={(event) => { if (event.pointerType !== "touch") setHovered(true); }}
        onPointerLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}
        onKeyDown={(event) => { if (event.key === "Escape") dismiss(); }}>
        <div className={styles.greetingArt} aria-hidden="true">
          {studioName.trim().toUpperCase() === "SPACE" && <span className={styles.cakePlaque}><SpaceLogoFull className={styles.cakeLogo} /></span>}
        </div>
        <div className={styles.greetingCopy}>
          <h2 id={headingId}>{title}</h2>
          <p>{message}</p>
          <p className={styles.signature}>{signature}</p>
        </div>
        <button className={styles.dismiss} aria-label={t("dismiss")} onClick={dismiss} type="button">
          <X aria-hidden="true" size={20} />
        </button>
      </section>
    </div> : null}
  </div>;
}
