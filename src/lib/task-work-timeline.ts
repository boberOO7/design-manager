import { z } from "zod";
import { addCalendarDays, instantToDateOnly, zonedWallTimeToIso } from "./calendar";

const minuteInstant = z.iso.datetime().regex(/T\d{2}:\d{2}:00(?:\.000)?Z$/);
export const taskTimeBlockSchema = z.object({ startsAt: minuteInstant, endsAt: minuteInstant });
export type TaskTimeBlock = z.infer<typeof taskTimeBlockSchema>;
export const taskTimeBlocksSchema = z.array(taskTimeBlockSchema);

export function taskBlockMinutes(block: TaskTimeBlock) {
  return (Date.parse(block.endsAt) - Date.parse(block.startsAt)) / 60_000;
}

export function taskBlocksMinutes(blocks: readonly TaskTimeBlock[] = []) {
  return blocks.reduce((total, block) => total + taskBlockMinutes(block), 0);
}

export function isTaskBlockOnDay(block: TaskTimeBlock, day: string) {
  return taskBlockMinutes(block) > 0 && instantToDateOnly(block.startsAt) === day
    && Date.parse(block.endsAt) <= Date.parse(zonedWallTimeToIso(`${addCalendarDays(day, 1)}T00:00`));
}

export function taskBlockFromWallTime(date: string, start: string, endDate: string, end: string, timeZone?: string) {
  if (!start || !end) return null;
  try {
    const block = { startsAt: zonedWallTimeToIso(`${date}T${start}`, timeZone), endsAt: zonedWallTimeToIso(`${endDate}T${end}`, timeZone) };
    return taskBlockMinutes(block) > 0 ? block : null;
  } catch {
    return null;
  }
}

export function buildTaskTimeBlock(date: string, start: string, end: string) {
  const endsAtMidnight = end === "24:00" || end === "00:00" && start !== end;
  return taskBlockFromWallTime(date, start, endsAtMidnight ? addCalendarDays(date, 1) : date, endsAtMidnight ? "00:00" : end);
}

export function canPlaceTaskTimeBlock(block: TaskTimeBlock, existing: readonly TaskTimeBlock[]) {
  return !existing.some(other => Date.parse(other.startsAt) < Date.parse(block.endsAt) && Date.parse(other.endsAt) > Date.parse(block.startsAt));
}

export function isValidTaskTimeBlocks(blocks: readonly TaskTimeBlock[], date: string, minutes: number) {
  const sorted = [...blocks].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  return taskBlocksMinutes(sorted) <= minutes && sorted.every((block, index) => isTaskBlockOnDay(block, date)
    && (index === 0 || Date.parse(sorted[index - 1].endsAt) <= Date.parse(block.startsAt)));
}
