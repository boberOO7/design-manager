import { z } from "zod";
import { formatCalendarClockTime } from "@/lib/calendar";

export const DEFAULT_WORKDAY_GUIDE = { startMinute: 9 * 60, endMinute: 18 * 60 };

export const workdayGuideSchema = z.object({
  startMinute: z.number().int().min(0).max(1439),
  endMinute: z.number().int().min(1).max(1440),
}).refine(({ startMinute, endMinute }) => startMinute < endMinute);

export type WorkdayGuide = z.infer<typeof workdayGuideSchema>;

export function formatDayMinute(minute: number) {
  return minute === 1440 ? "24:00" : formatCalendarClockTime(Math.floor(minute / 60), minute % 60);
}

export function parseDayMinute(value: string) {
  const time = value.trim();
  if (time === "24:00") return 1440;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
}
