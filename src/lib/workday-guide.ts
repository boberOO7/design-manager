import { z } from "zod";
import { formatCalendarClockTime } from "@/lib/calendar";

export const DEFAULT_WORKDAY_GUIDE = { startMinute: 9 * 60, endMinute: 18 * 60 };
export const MAX_LUNCH_MINUTES = 60;

export const workdayGuideSchema = z.object({
  startMinute: z.number().int().min(0).max(1439),
  endMinute: z.number().int().min(1).max(1440),
  fixedLunchStartMinute: z.number().int().min(0).max(1439).nullable().optional(),
  fixedLunchEndMinute: z.number().int().min(1).max(1440).nullable().optional(),
}).superRefine(({ startMinute, endMinute, fixedLunchStartMinute, fixedLunchEndMinute }, context) => {
  if (startMinute >= endMinute) {
    context.addIssue({ code: "custom", path: ["endMinute"], message: "Workday end must follow its start." });
  }

  if ((fixedLunchStartMinute == null) !== (fixedLunchEndMinute == null)) {
    context.addIssue({ code: "custom", path: ["fixedLunchEndMinute"], message: "Both fixed lunch times must be set together." });
    return;
  }

  if (fixedLunchStartMinute == null || fixedLunchEndMinute == null) return;
  if (fixedLunchStartMinute < startMinute || fixedLunchEndMinute > endMinute ||
    fixedLunchEndMinute <= fixedLunchStartMinute ||
    fixedLunchEndMinute - fixedLunchStartMinute > MAX_LUNCH_MINUTES) {
    context.addIssue({ code: "custom", path: ["fixedLunchEndMinute"], message: "Fixed lunch must fit within the workday and its maximum duration." });
  }
});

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
