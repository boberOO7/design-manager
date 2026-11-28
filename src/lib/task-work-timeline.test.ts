import { describe, expect, it } from "vitest";
import { DEFAULT_CALENDAR_FILTERS, filterCalendarItems, getCalendarRange, getTimedWeekSegments } from "./calendar";
import { buildTaskTimeBlock, isValidTaskTimeBlocks, taskBlocksMinutes } from "./task-work-timeline";
import { workLogInputSchema } from "./work-log";
import type { CalendarItem } from "@/types/calendar";

const date = "2026-11-24";

function block(day: string, start: string, end: string) {
  const result = buildTaskTimeBlock(day, start, end);
  if (!result) throw new Error("Invalid test interval");
  return result;
}

describe("task work timeline", () => {
  it("accepts split sessions and a duration-only remainder without counting either twice", () => {
    const blocks = [block(date, "08:30", "09:30"), block(date, "13:00", "13:30")];
    const entry = { activity_kind: "task", task_id: "98b2dfc4-3ccc-42f3-8e92-a389611cfd5d", review_round_id: null, minutes: 100, time_blocks: blocks };
    expect(taskBlocksMinutes(blocks)).toBe(90);
    expect(workLogInputSchema.safeParse({ date, entries: [entry] }).success).toBe(true);
    expect(workLogInputSchema.safeParse({ date, entries: [{ ...entry, minutes: 80 }] }).success).toBe(false);
    expect(isValidTaskTimeBlocks([blocks[0], block(date, "09:00", "10:00")], date, 120)).toBe(false);
  });

  it("uses elapsed minutes across DST, handles midnight, and rejects missing wall times", () => {
    expect(buildTaskTimeBlock("2026-03-29", "03:30", "04:30")).toBeNull();
    expect(taskBlocksMinutes([block("2026-03-29", "02:00", "05:00")])).toBe(120);
    expect(isValidTaskTimeBlocks([block(date, "23:30", "00:00")], date, 30)).toBe(true);
    expect(buildTaskTimeBlock(date, "23:30", "00:15")).toBeNull();
    expect(taskBlocksMinutes([block(date, "00:00", "24:00")])).toBe(1440);
  });

  it("places actual and planned time on the hourly grid without positioning untimed work", () => {
    const shared = { id: "task", title: "Review drawings", projectId: "project", userId: "me", personIds: ["me"],
      startDate: date, endDate: date, taskId: "task", projectName: "Studio project" };
    const items: CalendarItem[] = [
      { ...shared, ...block(date, "09:10", "10:00"), key: "actual", allDay: false, source: "work_log_entry", activityKind: "task", minutes: 50 },
      { ...shared, ...block(date, "09:00", "10:00"), key: "planned", allDay: false, source: "task_plan_slot", minutes: 60 },
      { ...shared, key: "untimed", allDay: true, source: "work_log_entry", activityKind: "task", minutes: 20 },
    ];
    expect(getCalendarRange("day", date)).toEqual({ start: date, end: date });
    expect(filterCalendarItems(items, { ...DEFAULT_CALENDAR_FILTERS, loggedWork: false }, "me").map(item => item.key)).toEqual(["planned"]);
    expect(filterCalendarItems(items, { ...DEFAULT_CALENDAR_FILTERS, plannedWork: false }, "me").map(item => item.key)).toEqual(["untimed", "actual"]);
    const segments = getTimedWeekSegments(items, [date]);
    expect(segments.map(({ itemId, startMinute, endMinute }) => [itemId, startMinute, endMinute]))
      .toEqual([["actual", 550, 600], ["planned", 540, 600]]);
  });
});
