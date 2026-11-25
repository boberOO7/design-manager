"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Select, SelectItem } from "@/components/ui/select";
import { AnimatedFormContent } from "@/components/ui/animated-form-content";
import { UserAvatar } from "@/components/ui/user-avatar";
import { formatStatisticsDuration } from "@/lib/statistics";
import { attendanceCategories, getAttendanceDebtHours, getAttendanceLeaveHours, type AttendanceCategory, type AttendanceStatistics } from "@/lib/statistics-attendance";
import { useStatisticsPeopleScope } from "./statistics-people-scope";

export function TeamAttendanceComparison({ report, categories, today, hasFuture }: {
  report: AttendanceStatistics; categories: AttendanceCategory[]; today: string; hasFuture: boolean;
}) {
  const t = useTranslations("Statistics");
  const locale = useLocale();
  const id = useId();
  const { showFormer } = useStatisticsPeopleScope();
  const [metric, setMetric] = useState<string>(categories[0]);
  const [expanded, setExpanded] = useState<string[]>([]);
  const metrics = [
    ...categories.map(key => ({ key, label: t(`absence_${key}`) })),
    { key: "makeup", label: t("makeupColumn") },
    { key: "debt", label: t("makeupDebt") },
    ...(hasFuture ? [{ key: "future", label: t("futureCommitments") }] : []),
  ];
  const people = report.employees.filter(person => showFormer || person.active);
  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(today));
  const selected = metrics.find(item => item.key === metric) ?? metrics[0];
  return <div className="sm:hidden" data-testid="attendance-comparison">
    <div className="space-y-1.5 border-t border-[var(--ui-border)] px-5 py-3">
      <label htmlFor={id} className="block text-xs font-medium text-[var(--ui-text-secondary)]">{t("compareMetric")}</label>
      <Select id={id} value={selected.key} onValueChange={setMetric}>
        {metrics.map(item => <SelectItem key={item.key} value={item.key}>{item.label}</SelectItem>)}
      </Select>
      <p className="text-xs leading-5 text-[var(--ui-text-muted)]">{t("employeeDetailsHint")}</p>
    </div>
    <ul>{people.map(person => {
      const name = person.name || t("formerEmployee");
      const open = expanded.includes(person.id);
      const detailsId = `${id}-${person.id}`;
      const leave = (category: AttendanceCategory) => formatStatisticsDuration(getAttendanceLeaveHours(person.elapsedLeave[category], report.workdayMinutes));
      const future = <div className="space-y-1 text-left font-normal">
        <p className="text-[var(--ui-text-muted)]">{t("asOf", { date })}</p>
        {attendanceCategories.filter(category => person.futureLeave[category].days || person.futureLeave[category].hours).map(category => <p key={category}>{t(`absence_${category}`)}: {formatStatisticsDuration(getAttendanceLeaveHours(person.futureLeave[category], report.workdayMinutes))} {t("durationUnit")}</p>)}
        {person.plannedMakeupHours === null ? <p><Link href="/calendar" className="underline underline-offset-2">{t("futureRecurringMakeup")}</Link></p>
          : person.plannedMakeupHours ? <p>{t("plannedMakeup")}: {formatStatisticsDuration(person.plannedMakeupHours)} {t("durationUnit")}</p>
            : !attendanceCategories.some(category => person.futureLeave[category].days || person.futureLeave[category].hours) ? <p>—</p> : null}
      </div>;
      const value = (key: string) => key === "makeup" ? formatStatisticsDuration(person.boundaryMakeupCount && !person.elapsedMakeupHours ? null : person.elapsedMakeupHours)
        : key === "debt" ? formatStatisticsDuration(getAttendanceDebtHours(person, report.workdayMinutes))
          : leave(categories.find(category => category === key) ?? categories[0]);
      return <li key={person.id} className="border-t border-[var(--ui-border-subtle)]">
        <button id={`${detailsId}-trigger`} type="button" aria-expanded={open} aria-controls={detailsId}
          onClick={() => setExpanded(current => open ? current.filter(value => value !== person.id) : [...current, person.id])}
          className="grid min-h-16 w-full grid-cols-[minmax(0,1fr)_auto_1rem] items-center gap-3 px-5 py-3 text-left transition-colors duration-200 hover:bg-[var(--ui-surface-subtle)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ui-focus)] motion-reduce:transition-none">
          <span className="min-w-0"><span className="flex items-center gap-2"><UserAvatar name={name} size="boardCard" decorative /><span className="min-w-0 break-words text-sm font-medium text-[var(--ui-text)]">{name}</span></span>
            <span className="mt-1 block text-xs leading-5 text-[var(--ui-text-muted)]">{selected.label}{!person.active ? ` · ${t("inactiveEmployee")}` : ""}</span>
          </span>
          {selected.key !== "future" ? <span className="text-right text-base font-semibold tabular-nums text-[var(--ui-text)]">{value(selected.key)}<span className="block text-xs font-normal text-[var(--ui-text-muted)]">{t("durationUnit")}</span></span> : null}
          <ChevronDown aria-hidden="true" className={`col-start-3 size-4 text-[var(--ui-text-muted)] transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />
        </button>
        {selected.key === "future" ? <div className="px-5 pb-3 text-xs leading-5 text-[var(--ui-text-secondary)]">{future}</div> : null}
        <AnimatedFormContent id={detailsId} labelledBy={`${detailsId}-trigger`} isOpen={open}>
          <div className="space-y-3 bg-[var(--ui-surface-subtle)] px-5 py-4 text-xs leading-5">
            <dl className="space-y-3">{metrics.filter(item => item.key !== "future").map(item => <div key={item.key} className="flex items-baseline justify-between gap-4"><dt className="text-[var(--ui-text-secondary)]">{item.label}</dt><dd className="shrink-0 font-semibold tabular-nums text-[var(--ui-text)]">{value(item.key)} <span className="font-normal text-[var(--ui-text-muted)]">{t("durationUnit")}</span></dd></div>)}</dl>
            {person.boundaryMakeupCount ? <p className="text-[var(--ui-warning-text)]">{t("unallocatedMakeup", { count: person.boundaryMakeupCount })}</p> : null}
            {hasFuture && selected.key !== "future" ? <div className="space-y-1 border-t border-[var(--ui-border)] pt-3"><p className="font-medium text-[var(--ui-text)]">{t("futureCommitments")}</p>{future}</div> : null}
            <Link href={`/team/${person.id}`} className="inline-flex min-h-11 items-center font-medium text-[var(--ui-text)] underline underline-offset-2">{t("employeeProfile", { name })}</Link>
          </div>
        </AnimatedFormContent>
      </li>;
    })}</ul>
    {!people.length ? <p className="px-5 py-4 text-xs text-[var(--ui-text-muted)]">{t("noEmployeesInScope")}</p> : null}
  </div>;
}
