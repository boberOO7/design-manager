import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { canonicalSummary, profitabilityReadInputSchema } from "./profitability-reads";

describe("canonicalSummary", () => {
  it("uses Finance's canonical recognized result formula with aggregate amounts", () => {
    const result = canonicalSummary({
      revenue: { amount: "1000.00", missingFxCount: 0 },
      direct_cost: { amount: "200.00", missingFxCount: 0 },
      labor: { amount: "300.00", missingFxCount: 0 },
      overhead: { amount: "50.00", missingFxCount: 0 },
    }, "2026-10-01", "2026-10-31", 2);

    expect(result.knownResult).toBe("450.00");
    expect(result.missingFxCount).toBe(0);
    expect(result.categories.labor.amount).toBe("300.00");
  });

  it("keeps known totals while preserving missing FX as an incomplete signal", () => {
    const result = canonicalSummary({
      revenue: { amount: "100.00", missingFxCount: 0 },
      direct_cost: { amount: "0.00", missingFxCount: 2 },
    }, "2026-10-01", "2026-10-31", 2);

    expect(result.knownResult).toBe("100.00");
    expect(result.missingFxCount).toBe(2);
    expect(result.categories.direct_cost.missingFxCount).toBe(2);
  });
});

describe("profitabilityReadInputSchema", () => {
  it("bounds a read to one canonical Finance month", () => {
    expect(profitabilityReadInputSchema.safeParse({ from: "2026-10-01", through: "2026-10-31" }).success).toBe(true);
    expect(profitabilityReadInputSchema.safeParse({ from: "2026-10-02", through: "2026-10-31" }).success).toBe(false);
    expect(profitabilityReadInputSchema.safeParse({ from: "2026-10-01", through: "2026-11-01" }).success).toBe(false);
  });
});
