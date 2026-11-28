"use client";

import { useLocale, useTranslations } from "next-intl";
import { Check } from "lucide-react";
import { parseDateOnly } from "@/lib/calendar";
import { isWorkLogDateEditable, type WeeklyWorkLog } from "@/lib/work-log";
import { Tooltip } from "@/components/ui/tooltip";
import styles from "./work-log-dialog.module.css";

export function WorkLogWeek({ week, today, onSelect, activeDate, disabled = false }: {
  week: WeeklyWorkLog; today: string; onSelect: (date: string) => void; activeDate: string; disabled?: boolean;
}) {
  const t = useTranslations("WorkLog");
  const locale = useLocale();
  const duration = (minutes: number) => t("duration", { hours: Math.floor(Math.round(minutes) / 60), minutes: Math.round(minutes) % 60 });
  const format = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short" });
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "short" });
  return <ul className={styles.weekDays} aria-label={t("week")}>
    {week.days.map(day => {
      const date = parseDateOnly(day.date);
      const future = !isWorkLogDateEditable(day.date, today);
      const dayDisabled = disabled || future;
      const status = t(day.submittedAt ? "completed" : day.kind === "day" || day.missing ? "notFilled" : `day_${day.kind}`);
      const description = `${format.format(date)}: ${status} · ${duration(day.totalMinutes)}`;
      const breakdown = `${t("tasks")}: ${duration(day.taskMinutes)} · ${t("reviews")}: ${duration(day.reviewMinutes)}${day.internalMinutes ? ` · ${t("internalWork")}: ${duration(day.internalMinutes)}` : ""}${day.calendarMinutes ? ` · ${t("calendarShort")}: ${duration(day.calendarMinutes)}` : ""}`;
      return <li key={day.date} className="min-w-0">
        <Tooltip content={`${description}\n${breakdown}`}><button type="button" data-work-log-day={day.date} disabled={dayDisabled}
          aria-pressed={activeDate === day.date} aria-current={day.date === today ? "date" : undefined} aria-label={description}
          data-future={future || undefined} className={styles.weekDay} onClick={() => onSelect(day.date)}>
          <span className={styles.weekday}>{weekday.format(date)}</span>
          <span className={styles.dayNumber}>{date.getDate()}</span>
          <span className={styles.dayMeta}>
            <span data-work-log-day-total>{Math.floor(Math.round(day.totalMinutes) / 60)}:{String(Math.round(day.totalMinutes) % 60).padStart(2, "0")}</span>
            <span className="grid size-2.5 shrink-0 place-items-center" aria-hidden="true">
              {day.submittedAt ? <Check className="size-2.5 text-[var(--ui-success-text)]" strokeWidth={2.5} /> : day.missing ? <span className="size-1 rounded-full bg-[var(--ui-warning-accent)]" /> : null}
            </span>
          </span>
        </button></Tooltip>
      </li>;
    })}
  </ul>;
}
