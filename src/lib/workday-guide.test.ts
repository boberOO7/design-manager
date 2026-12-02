import { expect, it } from "vitest";
import { workdayGuideSchema } from "./workday-guide";

it("keeps fixed lunch optional and validates its interval against the workday", () => {
  expect(workdayGuideSchema.safeParse({ startMinute: 540, endMinute: 1080 }).success).toBe(true);
  expect(workdayGuideSchema.safeParse({ startMinute: 540, endMinute: 1080,
    fixedLunchStartMinute: null, fixedLunchEndMinute: null }).success).toBe(true);
  expect(workdayGuideSchema.safeParse({ startMinute: 540, endMinute: 1080,
    fixedLunchStartMinute: 720, fixedLunchEndMinute: 780 }).success).toBe(true);
  for (const lunch of [
    { fixedLunchStartMinute: 720, fixedLunchEndMinute: null },
    { fixedLunchStartMinute: 720, fixedLunchEndMinute: 781 },
    { fixedLunchStartMinute: 480, fixedLunchEndMinute: 540 },
    { fixedLunchStartMinute: 1070, fixedLunchEndMinute: 1090 },
  ]) {
    expect(workdayGuideSchema.safeParse({ startMinute: 540, endMinute: 1080, ...lunch }).success).toBe(false);
  }
  const invalidTime = workdayGuideSchema.safeParse({ startMinute: 540, endMinute: 1080,
    fixedLunchStartMinute: Number.NaN, fixedLunchEndMinute: 780 });
  expect(invalidTime.success).toBe(false);
  if (!invalidTime.success) expect(invalidTime.error.issues[0].path[0]).toBe("fixedLunchStartMinute");
  const outsideGuide = workdayGuideSchema.safeParse({ startMinute: 540, endMinute: 1080,
    fixedLunchStartMinute: 1070, fixedLunchEndMinute: 1090 });
  expect(outsideGuide.success).toBe(false);
  if (!outsideGuide.success) expect(outsideGuide.error.issues[0].path[0]).toBe("fixedLunchEndMinute");
});
