import { describe, expect, it } from "vitest";
import { formatUkrainianPhone, getUkrainianPhoneDigits, normalizePhoneForCountry, normalizeUkrainianPhone, shouldFormatAsUkrainianPhone } from "./ukrainian-phone";
import { normalizeContractorPhone } from "./contractor-profile";

describe("Ukrainian contractor phone numbers", () => {
  const pastedFormats = ["+380671234567", "380671234567", "0671234567", "67 123 45 67", "+380 (67) 123-45-67"];

  it("normalizes common pasted formats to the database shape", () => {
    for (const phone of pastedFormats) expect(normalizeUkrainianPhone(phone)).toBe("+380671234567");
  });

  it("formats the editable value and limits input to nine digits after +380", () => {
    expect(formatUkrainianPhone("+380671234567")).toBe("+380 (67) 123-45-67");
    expect(getUkrainianPhoneDigits("+38067123456789")).toBe("671234567");
  });

  it("handles empty, too short, and non-phone values at contractor save time", () => {
    expect(normalizeContractorPhone("")).toBeNull();
    expect(normalizeContractorPhone("+380 (67)")).toBeNull();
    expect(normalizeContractorPhone("телефон 671234567")).toBeNull();
  });

  it("normalizes a submitted phone before persistence", () => {
    expect(normalizeContractorPhone("+380 (67) 123-45-67")).toBe("+380671234567");
  });

  it("accepts international contractor numbers without treating their digits as UA", () => {
    expect(normalizeContractorPhone("+44 (20) 1234-5678")).toBe("+442012345678");
    expect(normalizeContractorPhone("+299123456")).toBe("+299123456");
    expect(normalizeContractorPhone("0044 20 1234 5678")).toBe("+442012345678");
    expect(normalizeContractorPhone("+44 text")).toBeNull();
  });

  it("uses the UA mask without capturing foreign Lead phone values", () => {
    expect(shouldFormatAsUkrainianPhone("0671234567", "UA", true)).toBe(true);
    expect(shouldFormatAsUkrainianPhone("+44 20 1234 5678", "UA", true)).toBe(false);
    expect(shouldFormatAsUkrainianPhone("0671234567", "PL", true)).toBe(false);
    expect(normalizePhoneForCountry("+380 (67) 123-45-67", "UA")).toBe("+380671234567");
    expect(normalizePhoneForCountry(" +44 20 1234 5678 ", "UA")).toBe("+44 20 1234 5678");
  });
});
