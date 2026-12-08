import type { Contractor, ContractorCategory, ContractorSubcategory } from "@/data/queries/contractors";
import { contractorSegments, contractorSources, contractorStoredOptionLabel, findContractorOption } from "@/lib/contractor-options";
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
  source?: string;
  resource?: string;
  project?: string;
  rating?: string;
};
export const contractorSortColumns = ["name", "category", "subcategory", "country", "updated", "created", "rating", "projects"] as const;
export type ContractorDirectorySort = { column: (typeof contractorSortColumns)[number]; direction: "asc" | "desc" };

type DirectoryProjectIds = Readonly<Record<string, readonly string[]>>;

export function sortContractors(contractors: readonly Contractor[], sort: ContractorDirectorySort, locale: string, projectIds: DirectoryProjectIds = {}): Contractor[] {
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  const direction = sort.direction === "asc" ? 1 : -1;
  function value(contractor: Contractor) {
    switch (sort.column) {
      case "category": return contractor.category.name;
      case "subcategory": return contractor.subcategory?.name;
      case "country": return contractor.country_code ? getCountryName(contractor.country_code, locale) : undefined;
      case "rating": return contractor.rating?.average_score;
      case "updated": return contractor.updated_at;
      case "created": return contractor.created_at;
      case "projects": return projectIds[contractor.id]?.length ?? 0;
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

export function filterContractors(contractors: readonly Contractor[], filters: ContractorDirectoryFilters, projectIds: DirectoryProjectIds = {}): Contractor[] {
  const terms = filters.query.toLocaleLowerCase().trim().split(/\s+/u).filter(Boolean);
  const number = /^[+\d().\s-]+$/u.test(filters.query) ? filters.query.replace(/\D/gu, "") : "";
  const segmentKey = filters.segment && (findContractorOption(contractorSegments, filters.segment)?.value ?? filters.segment);
  const sourceKey = filters.source && (findContractorOption(contractorSources, filters.source)?.value ?? filters.source);
  return contractors.filter((contractor) => {
    const linked = projectIds[contractor.id] ?? [];
    const resources = contractor.designer_resources;
    const score = contractor.rating?.average_score;
    if ((filters.categoryId && contractor.category.id !== filters.categoryId)
      || (filters.subcategoryId && contractor.subcategory?.id !== filters.subcategoryId)
      || (filters.status && contractor.cooperation_status !== filters.status)
      || (filters.recommendedOnly && !contractor.is_recommended)
      || (filters.country && (contractor.country_code ?? "missing") !== filters.country)
      || (filters.kind && contractor.kind !== filters.kind)
      || (filters.city && contractor.city !== filters.city)
      || (segmentKey && (findContractorOption(contractorSegments, contractor.price_segment ?? "")?.value ?? contractor.price_segment) !== segmentKey)
      || (sourceKey && (findContractorOption(contractorSources, contractor.contact_source ?? "")?.value ?? contractor.contact_source) !== sourceKey)
      || (filters.rating === "unrated" && score !== undefined)
      || (filters.rating && filters.rating !== "unrated" && (score === undefined || score < Number(filters.rating)))
      || (filters.resource === "any" && !resources.length)
      || (filters.resource === "none" && resources.length > 0)
      || (filters.resource && filters.resource !== "any" && filters.resource !== "none" && !resources.includes(filters.resource))
      || (filters.project === "any" && !linked.length)
      || (filters.project === "none" && linked.length > 0)
      || (filters.project && filters.project !== "any" && filters.project !== "none" && !linked.includes(filters.project))
      || (filters.tag && !contractor.tags.includes(filters.tag))
      || (filters.blacklist === "only" && !contractor.blacklist_reason)
      || (filters.blacklist === "exclude" && contractor.blacklist_reason)) return false;
    if (!terms.length) return true;
    const contactFields = contractor.contacts.flatMap(({ name, phone, email, position }) => [name, phone, email, position]);
    if (number && [contractor.phone, ...contractor.contacts.map(({ phone }) => phone)].some((phone) => phone?.replace(/\D/gu, "").includes(number))) return true;
    const countryName = contractor.country_code && filters.locale ? getCountryName(contractor.country_code, filters.locale) : null;
    const locale = filters.locale ?? "en";
    const haystack = [
      contractor.name, contractor.category.name, contractor.subcategory?.name, contractor.phone, contractor.website_url,
      contractor.country_code, countryName, contractor.city, contractor.description, contractor.contact_source,
      contractor.contact_source && contractorStoredOptionLabel(contractorSources, contractor.contact_source, locale),
      contractor.price_segment, contractor.price_segment && contractorStoredOptionLabel(contractorSegments, contractor.price_segment, locale), ...contractor.emails, ...contractor.tags, ...contractor.brands, ...contactFields,
      ...contractor.external_links.filter(link => link.kind === "social").flatMap(({ label, url }) => [label, url]),
    ].filter(Boolean).join(" ").toLocaleLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}
