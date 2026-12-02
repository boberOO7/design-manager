import type { Contractor, ContractorCategory, ContractorSubcategory } from "@/data/queries/contractors";
import { getCountryName } from "@/lib/countries";

export type ContractorDirectoryFilters = {
  categoryId: string;
  subcategoryId: string;
  query: string;
  status?: Contractor["cooperation_status"] | "";
  recommendedOnly?: boolean;
  country?: string;
  kind?: string;
  city?: string;
  segment?: string;
  tag?: string;
  locale?: string;
  blacklist?: string;
};
export const contractorSortColumns = ["name", "category", "subcategory", "country", "updated", "rating"] as const;
export type ContractorDirectorySort = { column: (typeof contractorSortColumns)[number]; direction: "asc" | "desc" };

export function sortContractors(contractors: readonly Contractor[], sort: ContractorDirectorySort, locale: string): Contractor[] {
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  const direction = sort.direction === "asc" ? 1 : -1;
  function value(contractor: Contractor) {
    switch (sort.column) {
      case "category": return contractor.category.name;
      case "subcategory": return contractor.subcategory?.name;
      case "country": return contractor.country_code ? getCountryName(contractor.country_code, locale) : undefined;
      case "rating": return contractor.rating?.average_score;
      case "updated": return contractor.updated_at;
      default: return contractor.name;
    }
  }
  return [...contractors].sort((first, second) => {
    const firstValue = value(first);
    const secondValue = value(second);
    if (firstValue === undefined || secondValue === undefined) return Number(firstValue === undefined) - Number(secondValue === undefined) || collator.compare(first.name, second.name);
    const difference = typeof firstValue === "number" && typeof secondValue === "number"
      ? firstValue - secondValue : collator.compare(String(firstValue), String(secondValue));
    return direction * difference || collator.compare(first.name, second.name);
  });
}

export function getContractorSubcategories(categories: readonly ContractorCategory[], categoryId: string): readonly ContractorSubcategory[] {
  const subcategories = categoryId
    ? categories.find((category) => category.id === categoryId)?.subcategories ?? []
    : categories.flatMap((category) => category.subcategories);
  return [...subcategories].sort((first, second) => first.name.localeCompare(second.name, "uk"));
}

export function changeContractorCategoryFilter(categories: readonly ContractorCategory[], categoryId: string, subcategoryId: string): Pick<ContractorDirectoryFilters, "categoryId" | "subcategoryId"> {
  const isCompatible = getContractorSubcategories(categories, categoryId).some((subcategory) => subcategory.id === subcategoryId);
  return { categoryId, subcategoryId: isCompatible ? subcategoryId : "" };
}

export function filterContractors(contractors: readonly Contractor[], filters: ContractorDirectoryFilters): Contractor[] {
  const terms = filters.query.toLocaleLowerCase().trim().split(/\s+/u).filter(Boolean);
  const number = /^[+\d().\s-]+$/u.test(filters.query) ? filters.query.replace(/\D/gu, "") : "";
  return contractors.filter((contractor) => {
    if ((filters.categoryId && contractor.category.id !== filters.categoryId)
      || (filters.subcategoryId && contractor.subcategory?.id !== filters.subcategoryId)
      || (filters.status && contractor.cooperation_status !== filters.status)
      || (filters.recommendedOnly && !contractor.is_recommended)
      || (filters.country && (contractor.country_code ?? "missing") !== filters.country)
      || (filters.kind && contractor.kind !== filters.kind)
      || (filters.city && contractor.city !== filters.city)
      || (filters.segment && contractor.price_segment !== filters.segment)
      || (filters.tag && !contractor.tags.includes(filters.tag))
      || (filters.blacklist === "only" && !contractor.blacklist_reason)
      || (filters.blacklist === "exclude" && contractor.blacklist_reason)) return false;
    if (!terms.length) return true;
    const contactFields = contractor.contacts.flatMap(({ name, phone, email, position }) => [name, phone, email, position]);
    if (number && [contractor.phone, ...contractor.contacts.map(({ phone }) => phone)].some((phone) => phone?.replace(/\D/gu, "").includes(number))) return true;
    const countryName = contractor.country_code && filters.locale ? getCountryName(contractor.country_code, filters.locale) : null;
    const haystack = [
      contractor.name, contractor.category.name, contractor.subcategory?.name, contractor.phone, contractor.website_url,
      contractor.country_code, countryName, contractor.city, contractor.description, contractor.contact_source,
      contractor.price_segment, ...contractor.emails, ...contractor.tags, ...contractor.brands, ...contactFields,
      ...contractor.external_links.flatMap(({ label, url }) => [label, url]),
    ].filter(Boolean).join(" ").toLocaleLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}
