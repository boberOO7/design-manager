import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/data/queries/active-studio-membership", () => ({
  resolveActiveStudioMembership: async () => ({ status: "ACTIVE_STUDIO", membership: { system_role: "admin", studio_id: "studio" } }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: mocks.from }) }));

import { listEquipment } from "./reads";

it("identifies an open service for inventory returned by list_equipment", async () => {
  const inventory = {
    select: () => inventory, eq: () => inventory, order: () => inventory,
    range: async () => ({
      data: [{ id: "printer", lifecycle_state: "in_service" }, { id: "monitor", lifecycle_state: "active" }],
      count: 2, error: null,
    }),
  };
  const services = {
    select: () => services, eq: () => services, in: vi.fn(() => services),
    is: vi.fn(async () => ({
      data: [{ equipment_id: "printer", id: "service", event_type: "repair", started_on: "2026-12-01" }],
      error: null,
    })),
  };
  mocks.from.mockImplementation((table: string) => table === "equipment" ? inventory : services);

  await expect(listEquipment({})).resolves.toMatchObject({
    items: [
      { id: "printer", activeService: { id: "service", eventType: "repair", startedOn: "2026-12-01" } },
      { id: "monitor", activeService: null },
    ],
    total: 2, nextOffset: null,
  });
  expect(services.in).toHaveBeenCalledWith("equipment_id", ["printer"]);
  expect(services.is).toHaveBeenCalledWith("completed_on", null);
});
