import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ resolve: vi.fn(), createClient: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/data/queries/active-studio-membership", () => ({ resolveActiveStudioMembership: mocks.resolve }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));

import { crmLeadDetail } from "./reads";

const studioId = "10000000-0000-4000-8000-000000000001";
const adminId = "10000000-0000-4000-8000-000000000002";
const leadId = "10000000-0000-4000-8000-000000000003";
const actor = { userId: adminId, studioId, isAdmin: true };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolve.mockResolvedValue({ status: "ACTIVE_STUDIO", membership: {
    studio_id: studioId, system_role: "admin", authenticatedUserId: adminId,
  } });
});

describe("MCP CRM detail privacy", () => {
  it("requires the current administrator identity and active studio to match the delegated actor", async () => {
    await expect(crmLeadDetail({ leadId }, { ...actor, isAdmin: false })).resolves.toBeNull();
    await expect(crmLeadDetail({ leadId }, { ...actor, studioId: "10000000-0000-4000-8000-000000000004" })).resolves.toBeNull();
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("selects only approved detail fields and never returns private notes", async () => {
    const selected: string[] = [];
    const row = {
      id: leadId, client_name: "Avery", company: null, email: "avery@example.test", phone: null,
      source: "website", request_description: "Clinic interior", expected_project_type: "medical",
      expected_project_type_custom: null, city: "Kyiv", site_address: null, country_code: "UA",
      approximate_area: "100.00", budget_amount: "5000.00", budget_currency: "UAH",
      first_contact_date: "2026-11-01", next_contact_at: null, last_contacted_at: null,
      status: "new", invalid_reason: null, responsible_admin_id: adminId, project_id: null,
      updated_at: "2026-11-30T10:00:00.000Z", internal_notes: "never return this",
    };
    const builder = {
      select: vi.fn((columns: string) => { selected.push(columns); return builder; }),
      eq: vi.fn(() => builder),
      maybeSingle: vi.fn(async () => ({ data: row, error: null })),
    };
    mocks.createClient.mockResolvedValue({ from: vi.fn(() => builder) });

    const detail = await crmLeadDetail({ leadId }, actor);

    expect(selected).toHaveLength(1);
    expect(selected[0]).not.toContain("internal_notes");
    expect(detail).toMatchObject({ id: leadId, name: "Avery", status: "new", budget: { currency: "UAH" } });
    expect(JSON.stringify(detail)).not.toContain("never return this");
  });
});
