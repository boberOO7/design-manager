import { describe, expect, it } from "vitest";
import { getBirthdayGreetingOccurrence, isBirthdayToday } from "@/lib/birthday-experience";
import { getKyivDateOnly } from "@/lib/validation/project";

describe("birthday experience calendar", () => {
  it.each([
    ["2026-12-26", null],
    ["2026-12-27", "2026-12-27"],
    ["2027-01-01", "2026-12-27"],
    ["2027-01-03", "2026-12-27"],
    ["2027-01-04", null],
    ["2027-12-27", "2027-12-27"],
  ])("finds the occurrence on Kyiv date %s", (today, expected) => {
    expect(getBirthdayGreetingOccurrence("1988-12-27", today)).toBe(expected);
  });

  it("matches Calendar's leap birthday observance", () => {
    expect(isBirthdayToday("2000-02-29", "2027-02-28")).toBe(true);
    expect(isBirthdayToday("2000-02-29", "2028-02-28")).toBe(false);
    expect(isBirthdayToday("2000-02-29", "2028-02-29")).toBe(true);
    expect(getBirthdayGreetingOccurrence("2000-02-29", "2027-03-07")).toBe("2027-02-28");
    expect(getBirthdayGreetingOccurrence("2000-02-29", "2027-03-08")).toBeNull();
  });

  it.each([
    ["2000-12-01", "2026-11-30T21:59:59Z", "2026-11-30T22:00:00Z"],
    ["2000-07-01", "2026-06-30T20:59:59Z", "2026-06-30T21:00:00Z"],
  ])("starts %s at Kyiv midnight in winter and summer", (birthDate, before, after) => {
    expect(isBirthdayToday(birthDate, getKyivDateOnly(new Date(before)))).toBe(false);
    expect(isBirthdayToday(birthDate, getKyivDateOnly(new Date(after)))).toBe(true);
  });

  it("ignores an absent birthday and keeps day-of decoration out of the belated window", () => {
    expect(getBirthdayGreetingOccurrence(null, "2026-12-01")).toBeNull();
    expect(isBirthdayToday(null, "2026-12-01")).toBe(false);
    expect(isBirthdayToday("1990-11-30", "2026-12-01")).toBe(false);
  });
});
