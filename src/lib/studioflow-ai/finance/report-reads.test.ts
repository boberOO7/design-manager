import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { projectPersistedForecast } from "./report-reads";

describe("projectPersistedForecast", () => {
  it("keeps persisted cash totals while excluding forecast rows and issues", () => {
    const projected = projectPersistedForecast({
      version: 1,
      asOf: "2026-11-30",
      from: "2026-11-01",
      through: "2027-01-31",
      currency: "UAH",
      cashBase: "1200.00",
      cashIncomplete: false,
      months: [{ month: "2026-12-01", remaining: "300.00", closing: "1500.00" }],
      items: [{ description: "private compensation detail" }],
      issues: [{ label: "private employee" }],
    });

    expect(projected).toEqual({
      version: 1,
      asOf: "2026-11-30",
      from: "2026-11-01",
      through: "2027-01-31",
      cutover: null,
      currency: "UAH",
      scenario: null,
      horizon: null,
      cashBase: "1200.00",
      cashIncomplete: false,
      months: [{ month: "2026-12-01", remaining: "300.00", closing: "1500.00" }],
    });
    expect(JSON.stringify(projected)).not.toContain("private");
  });

  it("rejects malformed monthly aggregate entries", () => {
    expect(() => projectPersistedForecast({ months: [{ month: "bad", remaining: "0", closing: "0" }] })).toThrow();
  });
});
