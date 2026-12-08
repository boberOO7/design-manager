import { describe, expect, it, vi } from "vitest";
import { studioActions } from "./actions";
import { studioReads } from "./index";
import { listContractorsInput } from "./reads";

const ids = {
  actor: "73000000-0000-4000-8000-000000000001",
  studio: "73000000-0000-4000-8000-000000000002",
  category: "73000000-0000-4000-8000-000000000003",
  contractor: "73000000-0000-4000-8000-000000000004",
};
const actor = { userId: ids.actor, studioId: ids.studio, isAdmin: true };
const mocks = vi.hoisted(() => ({ candidates: vi.fn(), from: vi.fn(), ratings: vi.fn(), inserted: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/data/queries/contractors", () => ({
  getContractorDuplicateCandidates: mocks.candidates, getContractorRatingSummaries: mocks.ratings,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: mocks.from }) }));

const create = studioActions.find((tool) => tool.name === "create_contractor");
const update = studioActions.find((tool) => tool.name === "update_contractor");
const detail = studioReads.find((tool) => tool.name === "contractor_detail");
if (!create || !update || !detail) throw new Error("Missing contractor tools");

const request = {
  name: "Studio Works", categoryId: ids.category, subcategoryId: null, websiteUrl: null,
  phone: "0048 600 123 456", description: "Furniture supplier", countryCode: "PL", kind: "supplier",
  emails: ["studio@example.test"], contacts: [{ name: "Anna", email: "anna@example.test" }],
  designerResources: ["models_3d", "textures"],
};

function resultQuery(data: unknown) {
  const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data, error: null }) };
  return chain;
}

describe("contractor MCP profile", () => {
  it("keeps the expanded fields behind confidential access and rejects protected values in write inputs", () => {
    expect(create.scope).toBe("studioflow:confidential");
    expect(detail.scope).toBe("studioflow:confidential");
    expect(listContractorsInput.parse({ countryCode: "PL", kind: "supplier" })).toMatchObject({ countryCode: "PL", kind: "supplier" });
    expect(listContractorsInput.safeParse({ countryCode: "ZZ" }).success).toBe(false);
    expect(() => create.normalize({ ...request, commissions: "sensitive" })).toThrow();
    expect(() => create.normalize({ ...request, emails: [] })).toThrow();
    expect(() => create.normalize({ ...request, emails: undefined })).toThrow();
    expect(() => create.normalize({ ...request, designerResources: ["https://example.test"] })).toThrow();
    expect(studioActions.find((tool) => tool.name === "update_contractor")?.adminOnly).toBe(true);
  });

  it("keeps company email required on creation and protects populated email lists on updates", async () => {
    mocks.candidates.mockResolvedValue({ candidates: [], error: null });
    const current = {
      name: "Studio Works", cooperation_status: "verified", category_id: ids.category, subcategory_id: null,
      website_url: null, phone: null, description: null, emails: ["studio@example.test"], updated_at: "2026-12-01T00:00:00Z",
    };
    mocks.from.mockImplementation((table: string) => table === "contractor_categories"
      ? resultQuery({ id: ids.category, name: "Furniture", studio_id: ids.studio })
      : resultQuery(current));
    await expect(update.prepare({ ...request, contractorId: ids.contractor, emails: [] }, actor)).rejects.toThrow(/company email/);

    mocks.from.mockImplementation((table: string) => table === "contractor_categories"
      ? resultQuery({ id: ids.category, name: "Furniture", studio_id: ids.studio })
      : resultQuery({ ...current, emails: [] }));
    const { emails, ...requestWithoutEmail } = request;
    expect(emails).toEqual(["studio@example.test"]);
    await expect(update.prepare({ ...requestWithoutEmail, contractorId: ids.contractor }, actor))
      .resolves.toMatchObject({ summary: expect.stringContaining("Update contractor") });
  });

  it("previews a role-visible duplicate, rechecks the preview, and normalizes the international phone without importing private fields", async () => {
    const candidates = [{ id: ids.contractor, name: "Another record", phone: "+48600123456" }];
    mocks.candidates.mockResolvedValue({ candidates, error: null });
    mocks.from.mockImplementation((table: string) => table === "contractor_categories"
      ? resultQuery({ id: ids.category, name: "Furniture", studio_id: ids.studio })
      : { insert: mocks.inserted });
    mocks.inserted.mockReturnValue({ select: () => ({ single: async () => ({ data: { id: ids.contractor }, error: null }) }) });
    const preview = await create.prepare(request, actor);
    expect(preview.fields).toContainEqual({ label: "Cooperation status", value: "verified" });
    expect(preview.fields).toContainEqual({ label: "Possible duplicates", value: "Another record (phone)" });
    expect(preview.fields).toContainEqual({ label: "Designer resources available on the studio drive", value: JSON.stringify(request.designerResources, null, 2) });
    expect(mocks.candidates).toHaveBeenCalledWith(ids.studio);
    const context = { intentId: ids.contractor, origin: "http://localhost", snapshot: preview.snapshot };
    mocks.candidates.mockResolvedValueOnce({ candidates: [], error: null });
    expect(await create.execute(request, actor, context)).toEqual({ status: "failed" });
    expect(mocks.inserted).not.toHaveBeenCalled();
    expect(await create.execute(request, actor, context)).toMatchObject({ status: "completed", result: { status: "verified" } });
    expect(mocks.inserted).toHaveBeenCalledWith(expect.objectContaining({
      phone: "+48600123456", country_code: "PL", designer_resources: request.designerResources, emails: ["studio@example.test"], created_by: ids.actor,
    }));
    await expect(create.prepare({ ...request, cooperationStatus: "prospective" }, { ...actor, isAdmin: false })).rejects.toThrow(/administrators/);
  });

  it("returns a deep link and profile summary without serializing internal terms or blacklist reason", async () => {
    mocks.ratings.mockResolvedValue({ summaries: new Map(), error: null });
    mocks.from.mockImplementation((table: string) => table === "contractors" ? resultQuery({
      id: ids.contractor, name: "Studio Works", country_code: "PL", emails: ["studio@example.test"], contacts: [],
      designer_resources: ["bim_libraries"], blacklist_reason: "Internal rationale", terms: "Internal terms", commissions: "Internal terms",
    }) : { select: () => ({ eq: async () => ({ data: [], error: null }) }) });
    const result = await detail.execute({ contractorId: ids.contractor }, actor);
    expect(result).toMatchObject({ href: `/contractors/${ids.contractor}`, countryCode: "PL", blacklisted: true, rating: null, emails: ["studio@example.test"], designerResources: ["bim_libraries"] });
    expect(JSON.stringify(result)).not.toMatch(/Internal|blacklist_reason|commissions/);
    expect(mocks.from).not.toHaveBeenCalledWith("contractor_private_terms");
  });
});
