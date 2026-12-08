"use client";

import { Star, X } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import { contractorRatingColor } from "./contractor-rating-color";
import type { ContractorRatingCriterion } from "@/lib/contractor-profile";

const scores = [1, 2, 3, 4, 5];

export function ContractorStarRating({ criterion, value, average, onChange, disabled }: {
  criterion: ContractorRatingCriterion;
  value: number | null;
  average: number | null;
  onChange: (score: number | null) => void;
  disabled: boolean;
}) {
  const t = useTranslations("Contractors.profile");
  const format = useFormatter();
  const labelId = useId();
  const averageId = useId();
  const firstStar = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const label = t(`criteria.${criterion}`);
  const clearLabel = t("clearCriterion", { criterion: label });
  const displayedScore = (disabled ? null : preview) ?? value ?? 0;
  const activeColor = displayedScore ? contractorRatingColor(displayedScore) : undefined;

  return <div className="grid min-w-0 gap-y-0.5 py-2 @min-[21rem]:grid-cols-[minmax(0,1fr)_auto] @min-[21rem]:items-center @min-[21rem]:gap-x-2">
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
      <span id={labelId} className="text-sm font-medium leading-snug text-[var(--ui-text-secondary)] [overflow-wrap:anywhere]">{label}</span>
      {average !== null ? <span id={averageId} className="ui-numeric text-xs text-[var(--ui-text-muted)]">
        {t("criterionAverage", { score: format.number(average, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })}
      </span> : null}
    </div>
    <div className="flex min-w-0 items-center gap-1">
      <div role="radiogroup" aria-labelledby={labelId} aria-describedby={average === null ? undefined : averageId}
        className="inline-flex min-w-0" onPointerLeave={() => setPreview(null)} onKeyDown={() => setPreview(null)}>
        {scores.map(score => <label key={score}
          className="relative flex h-10 w-9 pointer-coarse:size-11 min-w-0 items-center justify-center"
          onPointerEnter={(event) => { if (!disabled && event.pointerType !== "touch") setPreview(score); }}>
          <input ref={score === 1 ? firstStar : undefined} type="radio" name={criterion} value={score}
            aria-label={t("scoreOption", { score })} checked={value === score} disabled={disabled}
            className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-default"
            onChange={() => { onChange(score); setPreview(null); }} />
          <span className="flex h-9 w-full items-center justify-center rounded-[var(--ui-radius-control)] peer-focus-visible:outline-2 peer-focus-visible:outline-[var(--ui-focus)]">
            <Star aria-hidden="true" strokeWidth={1.6} data-filled={score <= displayedScore}
              className="size-[1.375rem] transition-colors duration-150 motion-reduce:transition-none"
              style={score <= displayedScore
                ? { fill: "currentColor", color: activeColor }
                : { fill: "transparent", color: "var(--ui-text-muted)" }} />
          </span>
        </label>)}
      </div>
      <button type="button" aria-label={clearLabel} title={clearLabel} disabled={disabled || value === null}
        className="flex size-8 shrink-0 items-center justify-center rounded-[var(--ui-radius-control)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-muted)] hover:text-[var(--ui-text)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)] disabled:invisible"
        onClick={() => { onChange(null); setPreview(null); firstStar.current?.focus(); }}>
        <X aria-hidden="true" className="size-3.5" />
      </button>
    </div>
  </div>;
}
