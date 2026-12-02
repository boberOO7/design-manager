"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Clock3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form-field";
import { TimePicker } from "@/components/ui/time-picker";
import { formatDayMinute, parseDayMinute, workdayGuideSchema, type WorkdayGuide } from "@/lib/workday-guide";
import { saveStandardWorkday, saveWorkdayGuide } from "@/app/(app)/admin/actions";

export function WorkdaySettings({ initialMinutes, initialGuide }: { initialMinutes: number; initialGuide: WorkdayGuide }) {
  const t = useTranslations("Administration");
  const [hours, setHours] = useState(String(initialMinutes / 60));
  const [saved, setSaved] = useState(initialMinutes);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const minutes = Number(hours) * 60;
  const valid = hours.trim() !== "" && Number.isSafeInteger(minutes) && minutes > 0 && minutes <= 2147483647;
  async function save() {
    if (!valid || saving) return;
    setSaving(true); setError(false);
    try {
      if (!await saveStandardWorkday(minutes)) { setError(true); return; }
      setSaved(minutes);
    } catch { setError(true); }
    finally { setSaving(false); }
  }
  return <section aria-labelledby="workday-settings-heading" className="space-y-3">
    <h3 id="workday-settings-heading" className="flex items-center gap-2 text-base font-semibold"><Clock3 aria-hidden className="size-4 text-[var(--ui-text-secondary)]" />{t("standardWorkday")}</h3>
    <div className="flex flex-wrap items-end justify-between gap-3"><label className="grid gap-1 text-sm text-[var(--ui-text-secondary)]">{t("workdayHours")}<Input type="number" min="0" step="any" className="h-11 w-24 sm:h-9" value={hours} disabled={saving} onChange={event => setHours(event.target.value)} /></label>
      <Button type="button" size="compact" className="min-h-11 sm:min-h-9" disabled={!valid || minutes === saved || saving} onClick={() => void save()}>{saving ? t("vacationSaving") : t("vacationSave")}</Button>
    </div>
    {error ? <p role="alert" className="text-sm text-[var(--ui-danger-text)]">{t("workdaySaveFailed")}</p> : null}
    <WorkdayGuideSettings initialGuide={initialGuide} />
  </section>;
}

function WorkdayGuideSettings({ initialGuide }: { initialGuide: WorkdayGuide }) {
  const t = useTranslations("Administration");
  const locale = useLocale();
  const [start, setStart] = useState(formatDayMinute(initialGuide.startMinute));
  const [end, setEnd] = useState(formatDayMinute(initialGuide.endMinute));
  const [fixedLunch, setFixedLunch] = useState(initialGuide.fixedLunchStartMinute != null);
  const [lunchStart, setLunchStart] = useState(formatDayMinute(initialGuide.fixedLunchStartMinute ?? 12 * 60));
  const [lunchEnd, setLunchEnd] = useState(formatDayMinute(initialGuide.fixedLunchEndMinute ?? 13 * 60));
  const [saved, setSaved] = useState(initialGuide);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const guide = workdayGuideSchema.safeParse({ startMinute: parseDayMinute(start), endMinute: parseDayMinute(end),
    fixedLunchStartMinute: fixedLunch ? parseDayMinute(lunchStart) : null,
    fixedLunchEndMinute: fixedLunch ? parseDayMinute(lunchEnd) : null });
  const fixedLunchInvalid = !guide.success && guide.error.issues.some(issue =>
    issue.path[0] === "fixedLunchStartMinute" || issue.path[0] === "fixedLunchEndMinute");
  const unchanged = guide.success && guide.data.startMinute === saved.startMinute && guide.data.endMinute === saved.endMinute
    && (guide.data.fixedLunchStartMinute ?? null) === (saved.fixedLunchStartMinute ?? null)
    && (guide.data.fixedLunchEndMinute ?? null) === (saved.fixedLunchEndMinute ?? null);

  async function save() {
    if (!guide.success || unchanged || saving) return;
    setSaving(true);
    setError(false);
    try {
      if (await saveWorkdayGuide(guide.data)) setSaved(guide.data);
      else setError(true);
    } catch { setError(true); }
    finally { setSaving(false); }
  }

  return <section aria-labelledby="workday-guide-heading" className="space-y-2.5 border-t border-[var(--ui-border-subtle)] pt-3">
    <div className="space-y-0.5">
      <h4 id="workday-guide-heading" className="text-sm font-semibold">{t("workdayGuide")}</h4>
      <p className="text-xs text-[var(--ui-text-secondary)]">{t("workdayGuideDescription")}</p>
    </div>
    <div className="grid min-w-0 grid-cols-2 gap-2">
      <label className="grid min-w-0 gap-1 text-xs text-[var(--ui-text-secondary)]">{t("workdayGuideStart")}
        <TimePicker editable locale={locale} value={start} disabled={saving} onValueChange={setStart}
          className="h-11 w-24 gap-1 px-2 sm:h-9" inputProps={{ "aria-label": t("workdayGuideStart"), className: "w-0" }} />
      </label>
      <label className="grid min-w-0 gap-1 text-xs text-[var(--ui-text-secondary)]">{t("workdayGuideEnd")}
        <TimePicker editable locale={locale} value={end} disabled={saving} onValueChange={setEnd}
          className="h-11 w-24 gap-1 px-2 sm:h-9" inputProps={{ "aria-label": t("workdayGuideEnd"), className: "w-0" }} />
      </label>
    </div>
    <div className="space-y-2 border-t border-[var(--ui-border-subtle)] pt-2.5">
      <label className="flex min-h-9 items-center gap-2 text-sm text-[var(--ui-text-secondary)]">
        <input type="checkbox" className="size-4 accent-[var(--ui-focus)]" checked={fixedLunch} disabled={saving}
          onChange={event => setFixedLunch(event.target.checked)} />
        {t("fixedLunch")}
      </label>
      {fixedLunch ? <>
        <p className="text-xs text-[var(--ui-text-secondary)]">{t("fixedLunchDescription")}</p>
        <div className="flex flex-wrap gap-2">
          <label className="grid gap-1 text-xs text-[var(--ui-text-secondary)]">{t("fixedLunchStart")}
            <TimePicker editable locale={locale} value={lunchStart} disabled={saving} onValueChange={setLunchStart}
              className="h-11 w-24 gap-1 px-2 sm:h-9" inputProps={{ "aria-label": t("fixedLunchStart"), className: "w-0" }} />
          </label>
          <label className="grid gap-1 text-xs text-[var(--ui-text-secondary)]">{t("fixedLunchEnd")}
            <TimePicker editable locale={locale} value={lunchEnd} disabled={saving} onValueChange={setLunchEnd}
              className="h-11 w-24 gap-1 px-2 sm:h-9" inputProps={{ "aria-label": t("fixedLunchEnd"), className: "w-0" }} />
          </label>
        </div>
      </> : null}
    </div>
    <div className="flex justify-end">
      <Button type="button" size="compact" variant="outline" disabled={!guide.success || unchanged || saving} onClick={() => void save()}>
        {saving ? t("vacationSaving") : t("workdayGuideSave")}
      </Button>
    </div>
    {!guide.success || error ? <p role="alert" className="text-xs text-[var(--ui-danger-text)]">
      {t(guide.success ? "workdayGuideSaveFailed" : fixedLunchInvalid ? "fixedLunchInvalid" : "workdayGuideInvalid")}
    </p> : null}
  </section>;
}
