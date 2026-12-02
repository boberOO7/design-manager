import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ membership: vi.fn(), workItems: vi.fn() }));
vi.mock("@/data/queries/active-studio-membership", () => ({ resolveActiveStudioMembership: mocks.membership }));
vi.mock("@/data/queries/calendar", () => ({ getCalendarWorkItems: mocks.workItems }));

import { GET } from "./route";

beforeEach(() => { vi.clearAllMocks(); });

describe("Calendar work range", () => {
  it("returns only the authorized requested work range", async () => {
    mocks.membership.mockResolvedValue({ status: "ACTIVE_STUDIO", membership: { studio_id: "studio" } });
    mocks.workItems.mockResolvedValue([]);
    const response = await GET(new Request("https://studio.test/api/calendar/work?start=2026-11-30&end=2026-12-06"));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ items: [], range: { start: "2026-11-30", end: "2026-12-06" } });
    expect(mocks.workItems).toHaveBeenCalledExactlyOnceWith("studio", { start: "2026-11-30", end: "2026-12-06" });
  });

  it("rejects invalid or oversized ranges before reading work data", async () => {
    const response = await GET(new Request("https://studio.test/api/calendar/work?start=2026-01-01&end=2026-03-20"));
    expect(response.status).toBe(400);
    expect(mocks.workItems).not.toHaveBeenCalled();
  });

  it("requires an active verified studio membership", async () => {
    mocks.membership.mockResolvedValue({ status: "UNAUTHENTICATED" });
    const response = await GET(new Request("https://studio.test/api/calendar/work?start=2026-11-30&end=2026-12-06"));
    expect(response.status).toBe(403);
    expect(mocks.workItems).not.toHaveBeenCalled();
  });
});
