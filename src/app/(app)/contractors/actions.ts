"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { getActiveStudioAdmin } from "@/data/queries/active-studio-admin";
import { getActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { getContractorCategories, getContractorCountryUsage, getContractorDuplicateCandidates } from "@/data/queries/contractors";
import { createClient } from "@/lib/supabase/server";
import { CONTRACTOR_RATING_CRITERIA, canSaveContactPhones, canSaveContractorPhone, contractorDesignerResourcesSchema, findPotentialContractorDuplicates, normalizeContractorPhone, readContractorLinks } from "@/lib/contractor-profile";
import { parseContractorCsv, planContractorCsv, type ContractorCsvResult } from "@/lib/contractor-csv";
import { isContractorCategoryColorKey } from "@/lib/contractor-category-colors";
import { createContractorCategoryNameSchema, createContractorSchema, getContractorFormInput, type ContractorFormActionState, type ContractorFormField, type ContractorFormValues } from "@/lib/validation/contractor";

async function parseForm(formData: FormData): Promise<ContractorFormActionState | { values: ContractorFormValues }> {
  const t = await getTranslations("Contractors");
  const parsed = createContractorSchema({
    categoryRequired: t("validation.categoryRequired"), categoryTooLong: t("validation.categoryTooLong"),
    subcategoryTooLong: t("validation.subcategoryTooLong"),
    nameRequired: t("validation.nameRequired"), nameTooLong: t("validation.nameTooLong"),
    websiteTooLong: t("validation.websiteTooLong"), websiteInvalid: t("validation.websiteInvalid"),
    phoneTooLong: t("validation.phoneTooLong"), phoneInvalid: t("validation.phoneInvalid"),
  }).safeParse(getContractorFormInput(formData));
  if (parsed.success) return { values: parsed.data };
  const fieldErrors: Partial<Record<ContractorFormField, string>> = {};
  const flattened = parsed.error.flatten().fieldErrors;
  const profileErrors: Partial<Record<ContractorFormField, string>> = {
    emails: t("profile.emailsInvalid"), contacts: t("profile.contactsInvalid"), external_links: t("profile.linksInvalid"),
    country_code: t("profile.profileFieldsInvalid"), kind: t("profile.profileFieldsInvalid"), city: t("profile.profileFieldsInvalid"),
    brands: t("profile.profileFieldsInvalid"), tags: t("profile.profileFieldsInvalid"),
    designer_resources: t("profile.profileFieldsInvalid"),
    contact_source: t("profile.profileFieldsInvalid"), price_segment: t("profile.profileFieldsInvalid"),
  };
  for (const field of Object.keys(flattened) as ContractorFormField[]) {
    const message = flattened[field]?.[0];
    if (message) fieldErrors[field] = profileErrors[field] ?? message;
  }
  return { formError: t("validation.correctFields"), fieldErrors };
}

function nullable(value: string | undefined) {
  return value || null;
}

function getContractorValues(values: ContractorFormValues) {
  return {
    ...(values.cooperation_status ? { cooperation_status: values.cooperation_status } : {}),
    name: values.name,
    website_url: nullable(values.website_url),
    phone: nullable(values.phone),
    ...(values.country_code !== undefined ? { country_code: nullable(values.country_code) } : {}),
    ...(values.city !== undefined ? { city: nullable(values.city) } : {}),
    ...(values.kind !== undefined ? { kind: values.kind || null } : {}),
    ...(values.contact_source !== undefined ? { contact_source: nullable(values.contact_source) } : {}),
    ...(values.price_segment !== undefined ? { price_segment: nullable(values.price_segment) } : {}),
    ...(values.emails ? { emails: values.emails } : {}),
    ...(values.brands ? { brands: values.brands } : {}),
    ...(values.tags ? { tags: values.tags } : {}),
    ...(values.contacts ? { contacts: values.contacts.map((contact) => ({
      ...contact, phone: contact.phone ? normalizeContractorPhone(contact.phone) ?? contact.phone : "",
    })) } : {}),
    ...(values.designer_resources ? { designer_resources: values.designer_resources } : {}),
    description: nullable(values.description),
  };
}

async function saveContractor(contractorId: string | null, formData: FormData): Promise<ContractorFormActionState> {
  const [membership, t] = await Promise.all([getActiveStudioMembership(), getTranslations("Contractors")]);
  if (!membership) return { formError: t(contractorId ? "errors.updatePermission" : "errors.createPermission") };
  const parsed = await parseForm(formData);
  if (!("values" in parsed)) return parsed;
  const { values } = parsed;
  if (values.cooperation_status && membership.system_role !== "admin") return { formError: t("errors.cooperationPermission") };

  if (!z.uuid().safeParse(values.category).success || (values.subcategory && !z.uuid().safeParse(values.subcategory).success)) {
    return { formError: t("profile.classificationInvalid") };
  }

  const failure = { formError: t(contractorId ? "errors.updateFailed" : "errors.createFailed") };
  const supabase = await createClient();
  const { candidates, error: duplicateError } = await getContractorDuplicateCandidates(membership.studio_id);
  if (duplicateError) return failure;
  const current = contractorId ? candidates.find(({ id }) => id === contractorId) : null;
  if (contractorId && !current) return failure;
  if (!current ? !values.emails?.length : values.emails?.length === 0 && current.emails.length > 0) {
    return { formError: t("validation.correctFields"), fieldErrors: { emails: t("profile.emailRequired") } };
  }
  const phone = values.phone ? normalizeContractorPhone(values.phone) : null;
  if (!canSaveContractorPhone(values.phone, current?.phone)) {
    return { formError: t("validation.correctFields"), fieldErrors: { phone: t("validation.phoneInvalid") } };
  }
  if (!canSaveContactPhones(values.contacts, current?.contacts)) {
    return { formError: t("validation.correctFields"), fieldErrors: { contacts: t("profile.contactsInvalid") } };
  }
  const duplicates = findPotentialContractorDuplicates(values, candidates, contractorId ?? undefined);
  if (duplicates.length) {
    const duplicateConfirmation = createHash("sha256").update(JSON.stringify({ values, duplicates })).digest("hex");
    if (formData.get("duplicate_confirmation") !== duplicateConfirmation) return { duplicates, duplicateConfirmation };
  }

  const { data: category, error: categoryError } = await supabase.from("contractor_categories")
    .select("id").eq("studio_id", membership.studio_id).eq("id", values.category).maybeSingle();
  if (categoryError || !category) return { formError: t("validation.correctFields"), fieldErrors: { category: t("validation.categoryRequired") } };
  const subcategoryId = values.subcategory || null;
  if (subcategoryId) {
    const { data: subcategory, error } = await supabase.from("contractor_subcategories")
      .select("id").eq("category_id", category.id).eq("id", subcategoryId).maybeSingle();
    if (error || !subcategory) return { formError: t("validation.correctFields"), fieldErrors: { subcategory: t("profile.classificationInvalid") } };
  }
  let externalLinks = values.external_links;
  let previousLinks;
  if (formData.has("social_links_present") && externalLinks) {
    if (externalLinks.some(link => link.kind !== "social")) {
      return { formError: t("profile.linksInvalid") };
    }
    if (contractorId) {
      const { data, error } = await supabase.from("contractors").select("external_links").eq("id", contractorId).maybeSingle();
      if (error || !data) return failure;
      previousLinks = data.external_links;
      const storedLinks = readContractorLinks(previousLinks);
      const socialLinks = storedLinks.filter(link => link.kind === "social");
      externalLinks = JSON.stringify(socialLinks) === JSON.stringify(externalLinks)
        ? undefined
        : [...storedLinks.filter(link => link.kind === "resource"), ...externalLinks];
    }
  }
  const fields = {
    ...getContractorValues(values), phone: phone ?? (values.phone ? current?.phone ?? values.phone : null),
    category_id: category.id, subcategory_id: subcategoryId,
    ...(externalLinks ? { external_links: externalLinks } : {}),
  };
  const query = contractorId
    ? supabase.from("contractors").update(fields).eq("id", contractorId)
    : supabase.from("contractors").insert({ ...fields, created_by: membership.authenticatedUserId });
  if (externalLinks && previousLinks) query.eq("external_links", JSON.stringify(previousLinks));
  const { data, error } = await query.select("id").maybeSingle();
  if (error || !data) return failure;
  revalidatePath("/contractors");
  revalidatePath("/contractors/[contractorId]", "page");
  return { contractorId: data.id };
}

export async function importContractorsCsv(source: string, confirmation?: string): Promise<ContractorCsvResult> {
  const membership = await getActiveStudioMembership();
  if (!membership) return { error: "permission" };

  const parsed = parseContractorCsv(source);
  if ("error" in parsed) return { error: parsed.error };

  const [categories, candidates] = await Promise.all([
    getContractorCategories(membership.studio_id), getContractorDuplicateCandidates(membership.studio_id),
  ]);
  if (categories.error || candidates.error) return { error: "load" };
  const { rows, ready } = planContractorCsv(parsed, categories.categories, candidates.candidates, membership.system_role === "admin");
  const snapshot = createHash("sha256").update(JSON.stringify([membership.studio_id, membership.authenticatedUserId, rows, ready])).digest("hex");

  if (confirmation === undefined) return { rows, confirmation: ready.length ? snapshot : undefined };
  if (confirmation !== snapshot || !ready.length) return { error: "changed", rows, confirmation: ready.length ? snapshot : undefined };

  const db = await createClient();
  const payload = ready.map(({ values, categoryId, subcategoryId }) => ({
    ...getContractorValues(values),
    phone: values.phone ? normalizeContractorPhone(values.phone) : null,
    external_links: values.external_links,
    category_id: categoryId,
    subcategory_id: subcategoryId,
    created_by: membership.authenticatedUserId,
  }));
  const { data, error } = await db.from("contractors").insert(payload).select("id");
  if (error || !data) return { error: "save" };
  revalidatePath("/contractors");
  return { rows, imported: data.length };
}

export async function getContractorEditOptions() {
  const member = await getActiveStudioMembership();
  if (!member) return null;
  const [classification, countryUsage] = await Promise.all([
    getContractorCategories(member.studio_id),
    getContractorCountryUsage(member.studio_id),
  ]);
  return classification.error ? null : { categories: classification.categories, countryUsage };
}

export async function createContractor(
  _previousState: ContractorFormActionState,
  formData: FormData,
): Promise<ContractorFormActionState> {
  return saveContractor(null, formData);
}

export async function updateContractor(
  contractorId: string,
  _previousState: ContractorFormActionState,
  formData: FormData,
): Promise<ContractorFormActionState> {
  return saveContractor(contractorId, formData);
}

export async function createContractorClassification(name: string, categoryId?: string) {
  const [membership, t] = await Promise.all([getActiveStudioMembership(), getTranslations("Contractors")]);
  const failure = { error: t("profile.classificationFailed") };
  if (!membership) return failure;
  const parsed = createContractorCategoryNameSchema({
    categoryRequired: t("validation.categoryRequired"), categoryTooLong: t("validation.categoryTooLong"),
  }).safeParse(name);
  if (!parsed.success || (categoryId && !z.uuid().safeParse(categoryId).success)) return failure;
  const supabase = await createClient();
  const result = categoryId
    ? await supabase.rpc("resolve_contractor_subcategory", { p_category_id: categoryId, p_name: parsed.data })
    : await supabase.rpc("resolve_contractor_category", { p_name: parsed.data });
  if (result.error || !result.data) return failure;
  revalidatePath("/contractors");
  revalidatePath("/contractors/[contractorId]", "page");
  return { id: result.data, name: parsed.data };
}

export async function setContractorRecommendation(contractorId: string, recommended: boolean): Promise<{ error?: string }> {
  const [admin, t] = await Promise.all([getActiveStudioAdmin(), getTranslations("Contractors")]);
  if (!admin) return { error: t("errors.cooperationPermission") };
  if (!z.uuid().safeParse(contractorId).success || typeof recommended !== "boolean") return { error: t("errors.recommendationFailed") };
  const supabase = await createClient();
  const { data, error } = await supabase.from("contractors")
    .update({ is_recommended: recommended })
    .eq("id", contractorId).eq("cooperation_status", "verified")
    .select("id").maybeSingle();
  if (error || !data) {
    console.error("Unable to update contractor recommendation", error);
    return { error: t("errors.recommendationFailed") };
  }
  revalidatePath("/contractors");
  revalidatePath(`/contractors/${contractorId}`);
  return {};
}

export async function deleteContractor(contractorId: string): Promise<{ error?: string }> {
  const [admin, t] = await Promise.all([getActiveStudioAdmin(), getTranslations("Contractors")]);
  if (!admin) return { error: t("errors.deletePermission") };
  const supabase = await createClient();
  const { error } = await supabase.from("contractors").delete().eq("id", contractorId);
  if (error) {
    console.error("Unable to delete contractor", error);
    return { error: t("errors.deleteFailed") };
  }
  revalidatePath("/contractors");
  return {};
}

export async function updateContractorCategoryColor(categoryId: string, colorKey: string): Promise<{ error?: string }> {
  const [admin, t] = await Promise.all([getActiveStudioAdmin(), getTranslations("Contractors")]);
  if (!admin) return { error: t("categoryManagement.errors.permission") };
  if (!isContractorCategoryColorKey(colorKey)) return { error: t("categoryManagement.errors.colorFailed") };
  const supabase = await createClient();
  const { error } = await supabase.rpc("update_contractor_category_color", { p_category_id: categoryId, p_color_key: colorKey });
  if (error) {
    console.error("Unable to update contractor category color", error);
    return { error: t("categoryManagement.errors.colorFailed") };
  }
  revalidatePath("/contractors");
  return {};
}

export async function renameContractorCategory(categoryId: string, name: string): Promise<{ error?: string; name?: string }> {
  const [admin, t] = await Promise.all([getActiveStudioAdmin(), getTranslations("Contractors")]);
  if (!admin) return { error: t("categoryManagement.errors.permission") };
  const parsed = createContractorCategoryNameSchema({
    categoryRequired: t("validation.categoryRequired"),
    categoryTooLong: t("validation.categoryTooLong"),
  }).safeParse(name);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? t("categoryManagement.errors.renameFailed") };
  const supabase = await createClient();
  const { error } = await supabase.rpc("rename_contractor_category", { p_category_id: categoryId, p_name: parsed.data });
  if (error) {
    console.error("Unable to rename contractor category", error);
    return { error: error.message.includes("contractor_category_name_taken") ? t("categoryManagement.errors.nameTaken") : t("categoryManagement.errors.renameFailed") };
  }
  revalidatePath("/contractors");
  return { name: parsed.data };
}

export async function deleteContractorCategory(categoryId: string): Promise<{ error?: string }> {
  const [admin, t] = await Promise.all([getActiveStudioAdmin(), getTranslations("Contractors")]);
  if (!admin) return { error: t("categoryManagement.errors.permission") };
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_contractor_category", { p_category_id: categoryId });
  if (error) {
    console.error("Unable to delete contractor category", error);
    return { error: error.message.includes("contractor_category_in_use") ? t("categoryManagement.errors.inUse") : t("categoryManagement.errors.deleteFailed") };
  }
  revalidatePath("/contractors");
  return {};
}

export async function setContractorProjectLink(projectId: string, contractorId: string, linked: boolean): Promise<{ error?: string }> {
  const [membership, t] = await Promise.all([getActiveStudioMembership(), getTranslations("Contractors")]);
  const failure = { error: t("profile.saveError") };
  if (!membership || !z.uuid().safeParse(projectId).success || !z.uuid().safeParse(contractorId).success || typeof linked !== "boolean") return failure;
  const db = await createClient();
  const [project, contractor] = await Promise.all([
    db.from("projects").select("id").eq("id", projectId).eq("studio_id", membership.studio_id)
      .is("archived_at", null).neq("status", "archived").maybeSingle(),
    db.from("contractors").select("id, category:contractor_categories!inner(studio_id)")
      .eq("category.studio_id", membership.studio_id).eq("id", contractorId).maybeSingle(),
  ]);
  if (!project.data || !contractor.data || project.error || contractor.error) return failure;

  const { error } = linked
    ? await db.from("contractor_projects").upsert({ contractor_id: contractorId, project_id: projectId }, { ignoreDuplicates: true })
    : await db.from("contractor_projects").delete().eq("contractor_id", contractorId).eq("project_id", projectId);
  if (error) return failure;
  revalidatePath(`/contractors/${contractorId}`);
  revalidatePath(`/projects/${projectId}`);
  return {};
}

export async function savePrivateContractorTerms(contractorId: string, _state: PrivateTermsActionState, formData: FormData): Promise<PrivateTermsActionState> {
  const [admin, t] = await Promise.all([getActiveStudioAdmin(), getTranslations("Contractors")]);
  const failure = { error: t("profile.saveError") };
  if (!admin || !z.uuid().safeParse(contractorId).success) return failure;
  const db = await createClient();
  const { data: contractor } = await db.from("contractors").select("id, category:contractor_categories!inner(studio_id)")
    .eq("id", contractorId).eq("category.studio_id", admin.studio_id).maybeSingle();
  if (!contractor) return failure;
  const values = z.object({
    terms: z.string().trim(), discounts: z.string().trim(), commissions: z.string().trim(),
  }).safeParse(Object.fromEntries(formData));
  if (!values.success) return failure;
  const { terms, discounts, commissions } = values.data;
  const { error } = terms || discounts || commissions
    ? await db.from("contractor_private_terms").upsert({ contractor_id: contractorId, terms: terms || null, discounts: discounts || null, commissions: commissions || null })
    : await db.from("contractor_private_terms").delete().eq("contractor_id", contractorId);
  if (error) return failure;
  revalidatePath(`/contractors/${contractorId}`);
  return { saved: true };
}

type PrivateTermsActionState = { error?: string; saved?: boolean };


export type ContractorProfileActionState = { error?: string; saved?: boolean };

export async function updateContractorDesignerResources(contractorId: string, expected: string[], resources: string[]): Promise<ContractorProfileActionState> {
  const [membership, t] = await Promise.all([getActiveStudioMembership(), getTranslations("Contractors.profile")]);
  const failure = { error: t("saveError") };
  const before = contractorDesignerResourcesSchema.safeParse(expected);
  const after = contractorDesignerResourcesSchema.safeParse(resources);
  if (!membership || !z.uuid().safeParse(contractorId).success || !before.success || !after.success) return failure;

  const db = await createClient();
  const { data: contractor, error: lookupError } = await db.from("contractors")
    .select("category_id, category:contractor_categories!inner(studio_id)")
    .eq("id", contractorId).eq("category.studio_id", membership.studio_id).maybeSingle();
  if (lookupError || !contractor) return failure;

  const { data, error } = await db.from("contractors").update({ designer_resources: after.data })
    .eq("id", contractorId).eq("category_id", contractor.category_id)
    .filter("designer_resources", "eq", `{${before.data.join(",")}}`).select("id").maybeSingle();
  if (error) return failure;
  if (!data) {
    revalidatePath(`/contractors/${contractorId}`);
    return { error: t("designerResourcesChanged") };
  }

  revalidatePath(`/contractors/${contractorId}`);
  revalidatePath("/contractors");
  return { saved: true };
}

export async function addContractorReview(contractorId: string, _state: ContractorProfileActionState, formData: FormData): Promise<ContractorProfileActionState> {
  const [membership, t] = await Promise.all([getActiveStudioMembership(), getTranslations("Contractors")]);
  const failure = { error: t("profile.saveError") };
  const input = z.object({ body: z.string().trim().min(1), projectId: z.union([z.uuid(), z.literal("")]).optional() }).safeParse(Object.fromEntries(formData));
  if (!membership || !z.uuid().safeParse(contractorId).success || !input.success) return failure;
  const db = await createClient();
  const { data: contractor } = await db.from("contractors").select("id, category:contractor_categories!inner(studio_id)")
    .eq("id", contractorId).eq("category.studio_id", membership.studio_id).maybeSingle();
  if (!contractor) return failure;
  const { error } = await db.from("contractor_reviews").insert({
    contractor_id: contractorId, body: input.data.body, project_id: input.data.projectId || null,
  });
  if (error) return failure;
  revalidatePath(`/contractors/${contractorId}`);
  return { saved: true };
}

export async function saveContractorRating(contractorId: string, _state: ContractorProfileActionState, formData: FormData): Promise<ContractorProfileActionState> {
  const [admin, t] = await Promise.all([getActiveStudioAdmin(), getTranslations("Contractors")]);
  const failure = { error: t("profile.saveError") };
  if (!admin || !z.uuid().safeParse(contractorId).success) return failure;
  const db = await createClient();
  const { data: contractor } = await db.from("contractors").select("id, category:contractor_categories!inner(studio_id)")
    .eq("id", contractorId).eq("category.studio_id", admin.studio_id).maybeSingle();
  if (!contractor) return failure;
  let writeError;
  if (formData.get("clear") === "1") {
    const { error } = await db.from("contractor_ratings").delete()
      .eq("contractor_id", contractorId).eq("author_id", admin.authenticatedUserId);
    writeError = error;
  } else {
    const args: { p_contractor_id: string } & Partial<Record<`p_${(typeof CONTRACTOR_RATING_CRITERIA)[number]}`, number>> = { p_contractor_id: contractorId };
    for (const criterion of CONTRACTOR_RATING_CRITERIA) {
      const value = formData.get(criterion);
      if (!value) continue;
      if (typeof value !== "string" || !/^[1-5]$/u.test(value)) return failure;
      args[`p_${criterion}`] = Number(value);
    }
    if (Object.keys(args).length === 1) return { error: t("profile.ratingRequired") };
    const { error } = await db.rpc("save_contractor_rating", args);
    writeError = error;
  }
  if (writeError) return failure;
  revalidatePath("/contractors");
  revalidatePath(`/contractors/${contractorId}`);
  return { saved: true };
}

export async function saveContractorBlacklist(contractorId: string, _state: ContractorProfileActionState, formData: FormData): Promise<ContractorProfileActionState> {
  const [admin, t] = await Promise.all([getActiveStudioAdmin(), getTranslations("Contractors")]);
  const failure = { error: t("profile.saveError") };
  if (!admin || !z.uuid().safeParse(contractorId).success) return failure;
  const input = formData.get("reason");
  const clear = formData.get("clear") === "1";
  if (!clear && (typeof input !== "string" || !input.trim())) return failure;
  const db = await createClient();
  const { data: contractor } = await db.from("contractors").select("id, category:contractor_categories!inner(studio_id)")
    .eq("id", contractorId).eq("category.studio_id", admin.studio_id).maybeSingle();
  if (!contractor) return failure;
  const { data, error } = await db.from("contractors").update({
    blacklist_reason: !clear && typeof input === "string" ? input.trim() : null,
  }).eq("id", contractorId).select("id").maybeSingle();
  if (error || !data) return failure;
  revalidatePath("/contractors");
  revalidatePath(`/contractors/${contractorId}`);
  revalidatePath("/projects/[projectId]", "page");
  return { saved: true };
}
