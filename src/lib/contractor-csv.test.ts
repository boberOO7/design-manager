import { describe, expect, it } from "vitest";
import type { Contractor } from "@/data/queries/contractors";
import { exportContractorCsv, parseContractorCsv, planContractorCsv } from "./contractor-csv";

const category = { id: "furniture", name: "Меблі", colorKey: "blue", subcategories: [{ id: "chairs", name: "Стільці" }] };

describe("contractor CSV", () => {
  it("round-trips quoted fields, multiline descriptions and international phone numbers", () => {
    const item: Contractor = {
      id: "one", category, subcategory: category.subcategories[0], name: 'Дизайн, "Тест"', cooperation_status: "verified",
      is_recommended: false, website_url: null, phone: "+48600123456", description: "'Нотатка\nдругий рядок",
      created_by: "user", created_at: "", updated_at: "", emails: ["studio@example.test"], contacts: [],
      country_code: "PL", city: "Warszawa; Mokotów", kind: "supplier", contact_source: null, price_segment: null, tags: [],
      brands: ["Brand, Inc."], external_links: [], designer_resources: ["textures"], blacklist_reason: "Private sample", rating: null,
    };
    const csv = exportContractorCsv([item]);
    expect(csv).toMatch(/^\uFEFFname;category;subcategory;emails;phone;[^\r\n]+\r\n/u);
    expect(csv).toContain(';"Warszawa; Mokotów";');
    expect(csv).toContain("'+48600123456");
    expect(csv).not.toContain("Private sample");
    const parsed = parseContractorCsv(csv);
    if ("error" in parsed) throw new Error("Expected a parsed CSV");
    expect(planContractorCsv(parsed, [category], [], false).ready).toMatchObject([{ categoryId: "furniture", subcategoryId: "chairs", values: {
      name: item.name, phone: item.phone, city: item.city, description: item.description, brands: item.brands, designer_resources: item.designer_resources,
    } }]);
  });

  it("accepts semicolon files and checks duplicates, scope and required fields before importing", () => {
    const parsed = parseContractorCsv([
      "name;category;emails;cooperation_status",
      'Нова студія;Меблі;"one@example.test;two@example.test";verified',
      "Крамниця;Меблі;one@example.test;verified",
      "Неопублікована;Меблі;hidden@example.test;prospective",
      "Каталог;Невідома;cat@example.test;verified",
      "Без пошти;Меблі;;verified",
      "Стара студія;Меблі;existing@example.test;verified",
    ].join("\r\n"));
    if ("error" in parsed) throw new Error("Expected a parsed CSV");
    const report = planContractorCsv(parsed, [category], [{ id: "existing", name: "Стара студія" }], false);
    expect(report.rows.map(item => item.issue)).toEqual([undefined, "duplicate", "status", "category", "invalid", "duplicate"]);
    expect(report.ready[0].values.emails).toEqual(["one@example.test", "two@example.test"]);
  });

  it("rejects malformed quoting, ambiguous headers and unsupported columns", () => {
    expect(parseContractorCsv('name,category,emails\n"Test,cat,me@example.test')).toEqual({ error: "format" });
    expect(parseContractorCsv("name,category,emails,emails")).toEqual({ error: "headers" });
    expect(parseContractorCsv("name,category,emails,commission")).toEqual({ error: "headers" });
  });
});
