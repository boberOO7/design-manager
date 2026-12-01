import { addCalendarDays } from "@/lib/calendar";
import { annualCalendarDate } from "@/lib/calendar-system-events";

export function isBirthdayToday(birthDate: string | null | undefined, today: string): boolean {
  return Boolean(birthDate && annualCalendarDate(birthDate, Number(today.slice(0, 4))) === today);
}

export function getBirthdayGreetingOccurrence(birthDate: string | null | undefined, today: string): string | null {
  if (!birthDate) return null;
  const firstDay = addCalendarDays(today, -7);
  for (const year of new Set([today.slice(0, 4), firstDay.slice(0, 4)])) {
    const birthday = annualCalendarDate(birthDate, Number(year));
    if (birthday && birthday >= firstDay && birthday <= today) return birthday;
  }
  return null;
}

