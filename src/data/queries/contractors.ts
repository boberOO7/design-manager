import "server-only";

import { createClient } from "@/lib/supabase/server";
import { getActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { readContractorContacts, readContractorLinks, type ContractorContact, type ContractorLink, type ContractorRatingSummary } from "@/lib/contractor-profile";
import { countCountryUsage } from "@/lib/countries";
import type { Database } from "@/types/database.types";

export type ContractorSubcategory = { id: string; name: string };

export type ContractorCategory = {
  id: string;
  name: string;
  colorKey: string;
  subcategories: ContractorSubcategory[];
};

type ContractorRow = Database["public"]["Tables"]["contractors"]["Row"];
type ProfileFields = Pick<ContractorRow, "cooperation_status" | "is_recommended" | "emails" | "country_code" | "city" | "kind" | "contact_source" | "price_segment" | "brands" | "tags" | "designer_resources" | "blacklist_reason">;
export type Contractor = ProfileFields & {
  contacts: ContractorContact[];
  rating: ContractorRatingSummary | null;
  external_links: ContractorLink[];
  id: string;
  category: ContractorCategory;
  subcategory: ContractorSubcategory | null;
  name: string;
  website_url: string | null;
  phone: string | null;
  description: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
};

type ContractorQueryRow = Omit<Contractor, "category" | "contacts" | "external_links" | "rating"> & Pick<ContractorRow, "contacts" | "external_links"> & {
  category: { id: string; name: string; color_key: string };
  subcategory: ContractorSubcategory | null;
};

type CategoryQueryRow = {
  id: string;
  name: string;
  color_key: string;
  subcategories: ContractorSubcategory[];
};

const contractorFields = "id, category:contractor_categories!inner(id, name, color_key), subcategory:contractor_subcategories!contractors_subcategory_category_fkey(id, name), name, cooperation_status, is_recommended, website_url, phone, description, created_by, created_at, updated_at, emails, contacts, country_code, city, kind, contact_source, price_segment, brands, tags, external_links, designer_resources, blacklist_reason";

function mapContractor(contractor: ContractorQueryRow, rating: ContractorRatingSummary | null = null): Contractor {
  return {
    ...contractor, rating,
    contacts: readContractorContacts(contractor.contacts),
    external_links: readContractorLinks(contractor.external_links),
    category: {
      id: contractor.category.id,
      name: contractor.category.name,
      colorKey: contractor.category.color_key,
      subcategories: [],
    },
  };
}

export async function getContractorCategories(studioId: string) {
  const { data, error } = await (await createClient()).from("contractor_categories")
    .select("id, name, color_key, subcategories:contractor_subcategories(id, name)")
    .eq("studio_id", studioId).order("name")
    .overrideTypes<CategoryQueryRow[], { merge: false }>();
  return {
    error,
    categories: (data ?? []).map((category) => ({
      id: category.id, name: category.name, colorKey: category.color_key,
      subcategories: [...category.subcategories].sort((first, second) => first.name.localeCompare(second.name, "uk")),
    })),
  };
}

type DirectoryProject = { id: string; name: string };
export type ContractorDirectoryProjects = {
  options: DirectoryProject[];
  byContractor: Record<string, string[]>;
  error: boolean;
};

async function getContractorDirectoryProjects(studioId: string): Promise<ContractorDirectoryProjects> {
  const db = await createClient();
  const options = new Map<string, DirectoryProject>();
  const byContractor: Record<string, string[]> = {};

  for (let offset = 0; ; offset += 500) {
    const { data, error } = await db.from("contractor_projects")
      .select("contractor_id, project:projects!inner(id, name, studio_id)")
      .eq("project.studio_id", studioId).order("contractor_id").order("project_id").range(offset, offset + 499);
    if (error) {
      console.error("Unable to load contractor directory project links", error);
      return { options: [], byContractor: {}, error: true };
    }
    for (const { contractor_id, project } of data) {
      options.set(project.id, { id: project.id, name: project.name });
      (byContractor[contractor_id] ??= []).push(project.id);
    }
    if (data.length < 500) return { options: [...options.values()], byContractor, error: false };
  }
}

export async function getContractors(): Promise<{ categories: ContractorCategory[]; contractors: Contractor[]; projects: ContractorDirectoryProjects; error: boolean }> {
  const membership = await getActiveStudioMembership();
  if (!membership) return { categories: [], contractors: [], projects: { options: [], byContractor: {}, error: false }, error: false };
  const supabase = await createClient();
  const metadata = Promise.all([
    getContractorCategories(membership.studio_id), getContractorRatingSummaries(membership.studio_id),
    getContractorDirectoryProjects(membership.studio_id),
  ]);
  const contractors: Contractor[] = [];
  let contractorError = false;
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await supabase.from("contractors").select(contractorFields)
      .eq("category.studio_id", membership.studio_id).order("name").order("id").range(offset, offset + 499)
      .overrideTypes<ContractorQueryRow[], { merge: false }>();
    if (error) {
      console.error("Unable to load contractors", error);
      contractorError = true;
      break;
    }
    contractors.push(...data.map((contractor) => mapContractor(contractor)));
    if (data.length < 500) break;
  }
  const [{ categories, error: categoryError }, { summaries, error: ratingError }, projects] = await metadata;
  return {
    categories, projects, contractors: contractors.map((contractor) => ({ ...contractor, rating: summaries.get(contractor.id) ?? null })),
    error: contractorError || Boolean(categoryError || ratingError),
  };
}

export async function getContractorCountryUsage(studioId: string) {
  const db = await createClient();
  const counts: Record<string, number> = {};
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await db.from("contractors").select("country_code, category:contractor_categories!inner(studio_id)")
      .eq("category.studio_id", studioId).not("country_code", "is", null).order("id").range(offset, offset + 499);
    if (error) return {};
    countCountryUsage(data, counts);
    if (data.length < 500) return counts;
  }
}

export async function getContractorRecord(contractorId: string, studioId: string) {
  const { data, error } = await (await createClient()).from("contractors").select(contractorFields)
    .eq("category.studio_id", studioId).eq("id", contractorId).maybeSingle()
    .overrideTypes<ContractorQueryRow, { merge: false }>();
  if (error) throw new Error("Unable to load the contractor", { cause: error });
  return data ? mapContractor(data) : null;
}

export async function getPrivateContractorTerms(contractorId: string) {
  return (await createClient()).from("contractor_private_terms").select("terms, discounts, commissions")
    .eq("contractor_id", contractorId).maybeSingle();
}

export async function getProjectsForContractor(contractorId: string, studioId: string) {
  const db = await createClient();
  const [connections, projects] = await Promise.all([
    db.from("contractor_projects").select("project:projects!inner(id, name, status, archived_at)")
      .eq("contractor_id", contractorId),
    db.from("projects").select("id, name").eq("studio_id", studioId).neq("status", "archived").is("archived_at", null).order("name"),
  ]);
  return {
    linked: (connections.data ?? []).map(({ project }) => ({
      id: project.id, name: project.name, href: `/projects/${project.id}?view=overview`,
      canUnlink: project.status !== "archived" && !project.archived_at,
    })).sort((a, b) => a.name.localeCompare(b.name)),
    options: projects.data ?? [],
    error: Boolean(connections.error || projects.error),
  };
}

export async function getContractorsForProject(projectId: string, studioId: string, canEdit: boolean) {
  const db = await createClient();
  const [connections, contractors] = await Promise.all([
    db.from("contractor_projects").select("contractor:contractors!inner(id, name, blacklist_reason)").eq("project_id", projectId),
    canEdit
      ? db.from("contractors").select("id, name, category:contractor_categories!inner(studio_id)")
        .eq("category.studio_id", studioId).order("name")
      : { data: [], error: null },
  ]);
  return {
    linked: (connections.data ?? []).map(({ contractor }) => ({
      id: contractor.id, name: contractor.name, href: `/contractors/${contractor.id}`, canUnlink: canEdit, blacklisted: Boolean(contractor.blacklist_reason),
    })).sort((a, b) => a.name.localeCompare(b.name)),
    options: contractors.data ?? [],
    error: Boolean(connections.error || contractors.error),
  };
}


export async function getContractorRatingSummaries(studioId: string, contractorId?: string) {
  const db = await createClient();
  const summaries = new Map<string, ContractorRatingSummary>();
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await db.rpc("get_contractor_rating_summaries", { p_studio_id: studioId, p_contractor_id: contractorId }, { get: true })
      .order("contractor_id").range(offset, offset + 499);
    if (error) return { summaries, error };
    for (const rating of data) summaries.set(rating.contractor_id, rating);
    if (data.length < 500) return { summaries, error: null };
  }
}

export async function getContractorReviews(contractorId: string) {
  const db = await createClient();
  const reviews = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await db.from("contractor_reviews")
      .select("id, body, created_at, author:profiles!contractor_reviews_author_id_fkey(full_name), project:projects!contractor_reviews_project_id_fkey(id, name)")
      .eq("contractor_id", contractorId).order("created_at", { ascending: false }).order("id").range(offset, offset + 499);
    if (error) return { reviews, error };
    reviews.push(...data);
    if (data.length < 500) return { reviews, error: null };
  }
}

export async function getOwnContractorRating(contractorId: string, authorId: string) {
  return (await createClient()).from("contractor_ratings").select("quality, timeliness, value_score, communication, service, cooperation")
    .eq("contractor_id", contractorId).eq("author_id", authorId).maybeSingle();
}

export async function getContractorDuplicateCandidates(studioId: string) {
  const db = await createClient();
  const candidates = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await db.from("contractors")
      .select("id, name, phone, emails, contacts, website_url, category:contractor_categories!inner(studio_id)")
      .eq("category.studio_id", studioId).order("id").range(offset, offset + 499);
    if (error) return { candidates, error };
    candidates.push(...data.map((row) => ({ ...row, contacts: readContractorContacts(row.contacts) })));
    if (data.length < 500) return { candidates, error: null };
  }
}
