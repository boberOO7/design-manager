import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { changeContractorCategoryFilter, filterContractors, getContractorSubcategories, sortContractors } from "@/lib/contractor-subcategory-presentation";
import type { Contractor, ContractorCategory } from "@/data/queries/contractors";

const categories: ContractorCategory[] = [
  { id: "electrical", name: "Electrical", colorKey: "blue", subcategories: [{ id: "lighting", name: "Lighting" }, { id: "low-voltage", name: "Low voltage" }] },
  { id: "plumbing", name: "Plumbing", colorKey: "teal", subcategories: [{ id: "heating", name: "Heating" }] },
];

function contractor(overrides: Partial<Contractor>): Contractor {
  return { id: "one", category: categories[0], subcategory: null, name: "Acme", cooperation_status: "verified", is_recommended: false, website_url: null, phone: null, description: null, created_by: "user", created_at: "2026-08-18", updated_at: "2026-08-18", kind: null, brands: [], city: null, contacts: [], country_code: null, contact_source: null, emails: [], external_links: [], designer_resources: [], price_segment: null, tags: [], blacklist_reason: null, rating: null, ...overrides };
}

describe("contractor subcategory presentation", () => {
  it("combines status and recommendation with existing search and classification filters", () => {
    const items = [
      contractor({ id: "recommended", is_recommended: true, subcategory: categories[0].subcategories[0] }),
      contractor({ id: "ordinary" }),
      contractor({ id: "future", cooperation_status: "prospective" }),
    ];
    const filters = { categoryId: "", subcategoryId: "", query: "" };
    expect(filterContractors(items, filters)).toHaveLength(3);
    expect(filterContractors(items, { ...filters, status: "prospective" }).map(item => item.id)).toEqual(["future"]);
    expect(filterContractors(items, { ...filters, status: "verified" }).map(item => item.id)).toEqual(["recommended", "ordinary"]);
    expect(filterContractors(items, { ...filters, status: "prospective", recommendedOnly: true })).toEqual([]);
    expect(filterContractors(items, { ...filters, query: "ACME", categoryId: "electrical", subcategoryId: "lighting", recommendedOnly: true }).map(item => item.id)).toEqual(["recommended"]);
    expect(filterContractors(items, { ...filters, query: "other", recommendedOnly: true })).toEqual([]);
  });
  it("exposes a category's subcategories or the studio-wide options, resetting only incompatible filters", () => {
    expect(getContractorSubcategories(categories, "electrical").map((item) => item.id)).toEqual(["lighting", "low-voltage"]);
    expect(getContractorSubcategories(categories, "").map((item) => item.id)).toEqual(["heating", "lighting", "low-voltage"]);
    expect(changeContractorCategoryFilter(categories, "plumbing", "lighting")).toEqual({ categoryId: "plumbing", subcategoryId: "" });
    expect(changeContractorCategoryFilter(categories, "", "lighting")).toEqual({ categoryId: "", subcategoryId: "lighting" });
  });

  it("keeps category-only contractors visible and narrows only by a matching subcategory", () => {
    const contractors = [contractor({ id: "category-only" }), contractor({ id: "lighting", subcategory: categories[0].subcategories[0] })];
    expect(filterContractors(contractors, { categoryId: "electrical", subcategoryId: "", query: "" }).map((item) => item.id)).toEqual(["category-only", "lighting"]);
    expect(filterContractors(contractors, { categoryId: "electrical", subcategoryId: "lighting", query: "" }).map((item) => item.id)).toEqual(["lighting"]);
  });

  it("sorts names and categories naturally in both directions without mutating the directory", () => {
    const items = [
      contractor({ id: "ten", name: "Studio 10", category: categories[1] }),
      contractor({ id: "two", name: "studio 2" }),
      contractor({ id: "one", name: "Studio 1" }),
    ];
    expect(sortContractors(items, { column: "name", direction: "asc" }, "uk").map((item) => item.id)).toEqual(["one", "two", "ten"]);
    expect(sortContractors(items, { column: "name", direction: "desc" }, "uk").map((item) => item.id)).toEqual(["ten", "two", "one"]);
    expect(sortContractors(items, { column: "category", direction: "asc" }, "uk").map((item) => item.id)).toEqual(["one", "two", "ten"]);
    expect(sortContractors(items, { column: "category", direction: "desc" }, "uk").map((item) => item.id)).toEqual(["ten", "one", "two"]);
    expect(items.map((item) => item.id)).toEqual(["ten", "two", "one"]);
  });

  it("keeps missing subcategories last and applies sorting to the filtered results", () => {
    const items = [
      contractor({ id: "missing", name: "Studio 1" }),
      contractor({ id: "lighting", name: "Studio 2", subcategory: categories[0].subcategories[0] }),
      contractor({ id: "voltage", name: "Studio 3", subcategory: categories[0].subcategories[1] }),
      contractor({ id: "plumbing", name: "Other", category: categories[1] }),
    ];
    const filtered = filterContractors(items, { categoryId: "electrical", subcategoryId: "", query: "studio" });
    expect(sortContractors(filtered, { column: "subcategory", direction: "asc" }, "uk").map((item) => item.id)).toEqual(["lighting", "voltage", "missing"]);
    expect(sortContractors(filtered, { column: "subcategory", direction: "desc" }, "uk").map((item) => item.id)).toEqual(["voltage", "lighting", "missing"]);
  });

  it("combines country, type, city, segment and tag with structured search", () => {
    const items = [
      contractor({ id: "ua", country_code: "UA" }),
      contractor({ id: "pl", country_code: "PL", city: "Warszawa", kind: "supplier", price_segment: "Premium", brands: ["Klara"], tags: ["lighting"], contacts: [{ name: "Anna", phone: "+48600123456", email: "a@example.test" }] }),
      contractor({ id: "legacy" }),
    ];
    const filters = { categoryId: "", subcategoryId: "", query: "", locale: "en" };
    expect(filterContractors(items, { ...filters, country: "PL", city: "Warszawa", kind: "supplier", segment: "Premium", tag: "lighting", query: "Poland Klara Anna" }).map(({ id }) => id)).toEqual(["pl"]);
    expect(filterContractors(items, { ...filters, query: "+48 (600) 123" }).map(({ id }) => id)).toEqual(["pl"]);
    expect(filterContractors(items, { ...filters, country: "missing" }).map(({ id }) => id)).toEqual(["legacy"]);
    expect(sortContractors(items, { column: "country", direction: "asc" }, "en").map(({ id }) => id)).toEqual(["pl", "ua", "legacy"]);
  });

  it("finds built-in selections in the current language and groups existing segment labels", () => {
    const items = [
      contractor({ id: "preset", price_segment: "Premium", contact_source: "Referral" }),
      contractor({ id: "legacy", price_segment: "Преміум", contact_source: "Рекомендація" }),
      contractor({ id: "custom", price_segment: "Індивідуальний" }),
    ];
    const filters = { categoryId: "", subcategoryId: "", locale: "uk" };
    expect(filterContractors(items, { ...filters, query: "рекомендація преміум", segment: "Premium" }).map(item => item.id))
      .toEqual(["preset", "legacy"]);
    expect(filterContractors(items, { ...filters, query: "", segment: "Індивідуальний" }).map(item => item.id))
      .toEqual(["custom"]);
  });

  it("combines resources, source, rating and visible project filters and sorts by project count or creation", () => {
    const items = [
      contractor({ id: "matches", contact_source: "Referral", designer_resources: ["models_3d"], created_at: "2026-11-01",
        rating: { average_score: 4.5, rating_count: 1, quality: 4.5, timeliness: null, communication: null, value_score: null, service: null, cooperation: null } }),
      contractor({ id: "unrated", contact_source: "Рекомендація", designer_resources: ["textures"], created_at: "2026-12-01" }),
      contractor({ id: "more", name: "Other", created_at: "2026-10-01" }),
    ];
    const ids = { matches: ["one"], more: ["one", "two"] };
    const filters = { categoryId: "", subcategoryId: "", query: "" };
    expect(filterContractors(items, { ...filters, source: "Рекомендація", resource: "models_3d", rating: "4", project: "one" }, ids).map(item => item.id)).toEqual(["matches"]);
    expect(filterContractors(items, { ...filters, rating: "unrated", project: "none" }, ids).map(item => item.id)).toEqual(["unrated"]);
    expect(sortContractors(items, { column: "projects", direction: "desc" }, "en", ids).map(item => item.id)).toEqual(["more", "matches", "unrated"]);
    expect(sortContractors(items, { column: "created", direction: "desc" }, "en", ids).map(item => item.id)).toEqual(["unrated", "matches", "more"]);
  });

  it("keeps both category levels available in the directory", async () => {
    const directoryPath = new URL("../components/contractors/contractor-directory.tsx", import.meta.url);
    const source = await readFile(directoryPath, "utf8");
    expect(source).toContain('t("columns.subcategory")');
    expect(source).toContain("{contractor.category.name}");
    expect(source).not.toContain('aria-hidden="true" className="text-xs leading-none text-[var(--ui-text-muted)]">›</span>');
    expect(source).toContain("{contractor.subcategory.name}");
  });

  it("keeps dynamic category badges contained and discoverable in the category filter", async () => {
    const directoryPath = new URL("../components/contractors/contractor-directory.tsx", import.meta.url);
    const source = await readFile(directoryPath, "utf8");

    expect(source).toContain('className="block min-w-0"');
    expect(source).toContain('inline-flex max-w-full min-w-0 items-center rounded-md');
    expect(source).toContain('className="min-w-0 truncate whitespace-nowrap">{item.name}</span>');
    expect(source).toContain('content={item.name}');
  });
});
