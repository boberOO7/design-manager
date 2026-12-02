"use client";

import { useLocale, useTranslations } from "next-intl";
import { Check } from "lucide-react";
import { addCalendarDays, parseDateOnly } from "@/lib/calendar";
import { isWorkLogDateEditable, type WeeklyWorkLog } from "@/lib/work-log";
import { Tooltip } from "@/components/ui/tooltip";
import styles from "./work-log-dialog.module.css";

export function WorkLogWeek({ start, week, today, onSelect, activeDate, disabled = false }: {
  start: string; week?: WeeklyWorkLog; today: string; onSelect: (date: string) => void; activeDate: string; disabled?: boolean;
}) {
  const t = useTranslations("WorkLog");
  const locale = useLocale();
  const duration = (minutes: number) => t("duration", { hours: Math.floor(Math.round(minutes) / 60), minutes: Math.round(minutes) % 60 });
  const format = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short" });
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "short" });
  return <ul className={styles.weekDays} aria-label={t("week")}>
    {Array.from({ length: 7 }, (_, index) => {
      const dayDate = addCalendarDays(start, index);
      const day = week?.days.find(summary => summary.date === dayDate);
      const date = parseDateOnly(dayDate);
      const future = !isWorkLogDateEditable(dayDate, today);
      const status = day && t(day.submittedAt ? "completed" : day.kind === "day" || day.missing ? "notFilled" : `day_${day.kind}`);
      const description = day ? `${format.format(date)}: ${status} · ${duration(day.totalMinutes)}` : format.format(date);
      const breakdown = day && `${t("tasks")}: ${duration(day.taskMinutes)} · ${t("reviews")}: ${duration(day.reviewMinutes)}${day.internalMinutes ? ` · ${t("internalWork")}: ${duration(day.internalMinutes)}` : ""}${day.calendarMinutes ? ` · ${t("calendarShort")}: ${duration(day.calendarMinutes)}` : ""}`;
      return <li key={dayDate} className="min-w-0">
        <Tooltip content={breakdown && `${description}\n${breakdown}`}><button type="button" data-work-log-day={dayDate} disabled={disabled || future}
          aria-pressed={activeDate === dayDate} aria-current={dayDate === today ? "date" : undefined} aria-label={description}
          data-future={future || undefined} className={styles.weekDay} onClick={() => onSelect(dayDate)}>
          <span className={styles.weekDayFace}>
            <span className={styles.weekday}>{weekday.format(date)}</span>
            <span className={styles.dayNumber}>{date.getDate()}</span>
            <span className={styles.dayMeta}>
              <span data-work-log-day-total>{day ? `${Math.floor(Math.round(day.totalMinutes) / 60)}:${String(Math.round(day.totalMinutes) % 60).padStart(2, "0")}` : "—"}</span>
              {day?.submittedAt ? <Check aria-hidden className="size-2.5 shrink-0 text-[var(--ui-success-text)]" strokeWidth={2.5} />
                : day?.missing ? <span aria-hidden className="size-1 shrink-0 rounded-full bg-[var(--ui-warning-accent)]" /> : null}
            </span>
          </span>
        </button></Tooltip>
      </li>;
    })}
  </ul>;
}
