import { describe, expect, it } from "vitest";
import { buildCrmLeadWriteRecord, crmLeadWriteInput, type CrmLeadLegacyFields } from "./lead-write";

const input = crmLeadWriteInput.parse({
  client_name: "Avery",
  company: "",
  email: "AVERY@EXAMPLE.TEST",
  phone: "+380 (50) 123 45 67",
  source: "website",
  source_custom: "",
  request_description: "Studio update",
  expected_project_type: "medical",
  expected_project_type_custom: "",
  city: "Kyiv",
  site_address: "",
  city_geonames_id: "",
  country_code: "UA",
  approximate_area: "100",
  budget_amount: "5000",
  budget_currency: "EUR",
  responsible_admin_id: "",
  first_contact_date: "2026-11-30",
  next_contact_date: "2026-12-01",
  next_contact_time: "09:30",
  status: "new",
});

const legacy: CrmLeadLegacyFields = {
  country: "Ukraine",
  country_code: null,
  budget_note: "Legacy budget details",
  budget_amount: null,
  budget_currency: null,
};

describe("CRM lead write normalization", () => {
  it("builds the shared CRM record without including private notes", () => {
    const result = buildCrmLeadWriteRecord(input, null, { includeStatus: true });

    expect(result).toEqual({ record: expect.objectContaining({
      client_name: "Avery",
      email: "avery@example.test",
      source: "website",
      budget_amount: 5000,
      budget_currency: "EUR",
      next_contact_at: expect.any(String),
      status: "new",
    }) });
    if ("record" in result) expect(result.record).not.toHaveProperty("internal_notes");
  });

  it("preserves legacy country and budget when an editor leaves them unchanged", () => {
    const result = buildCrmLeadWriteRecord(crmLeadWriteInput.parse({ ...input, country_code: "__legacy__", budget_amount: "" }), legacy);

    expect(result).toMatchObject({ record: {
      country: "Ukraine",
      country_code: null,
      budget_note: "Legacy budget details",
      budget_amount: null,
      budget_currency: null,
    } });
  });

  it("rejects invalid amounts and legacy country selections without a matching legacy row", () => {
    expect(buildCrmLeadWriteRecord(crmLeadWriteInput.parse({ ...input, budget_amount: "not money" }), null)).toEqual({ error: "invalid_budget" });
    expect(buildCrmLeadWriteRecord(crmLeadWriteInput.parse({ ...input, country_code: "__legacy__" }), null)).toEqual({ error: "invalid_country" });
  });

  it("rejects attempts to include private internal notes in an MCP lead write", () => {
    expect(() => crmLeadWriteInput.parse({ ...input, internal_notes: "Private" })).toThrow();
  });
});
