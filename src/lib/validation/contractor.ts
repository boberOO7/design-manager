import { z } from "zod";
import { isCountryCode } from "@/lib/countries";
import { CONTRACTOR_KINDS, contractorContactSchema, contractorDesignerResourcesSchema, contractorEmail, contractorLinkSchema, findPotentialContractorDuplicates } from "@/lib/contractor-profile";

export type ContractorValidationMessages = {
  categoryRequired: string;
  categoryTooLong: string;
  subcategoryTooLong: string;
  nameRequired: string;
  nameTooLong: string;
  websiteTooLong: string;
  websiteInvalid: string;
  phoneTooLong: string;
  phoneInvalid: string;
};

export function createContractorCategoryNameSchema(messages: Pick<ContractorValidationMessages, "categoryRequired" | "categoryTooLong">) {
  return z.string().trim().min(1, messages.categoryRequired).max(100, messages.categoryTooLong);
}

export function createContractorSchema(messages: ContractorValidationMessages) {
  const optionalText = (maximum: number, message: string) => z.string().trim().max(maximum, message).optional();
  return z.object({
    cooperation_status: z.enum(["verified", "prospective"]).optional(),
    category: createContractorCategoryNameSchema(messages),
    subcategory: optionalText(100, messages.subcategoryTooLong),
    name: z.string().trim().min(1, messages.nameRequired).max(200, messages.nameTooLong),
    website_url: optionalText(500, messages.websiteTooLong).refine(
      (value) => !value || /^https?:\/\//i.test(value),
      messages.websiteInvalid,
    ),
    phone: optionalText(32, messages.phoneTooLong),
    description: z.string().optional(),
    country_code: z.string().refine((value) => !value || isCountryCode(value)).optional(),
    city: z.string().trim().max(200).optional(),
    kind: z.union([z.enum(CONTRACTOR_KINDS), z.literal("")]).optional(),
    contact_source: z.string().trim().max(200).optional(),
    price_segment: z.string().trim().max(200).optional(),
    emails: z.array(contractorEmail).optional(),
    brands: z.array(z.string().max(200)).optional(),
    tags: z.array(z.string().max(200)).optional(),
    contacts: z.array(contractorContactSchema).optional(),
    external_links: z.array(contractorLinkSchema).optional(),
    designer_resources: contractorDesignerResourcesSchema.optional(),
  }).strict();
}

export type ContractorFormValues = z.infer<ReturnType<typeof createContractorSchema>>;
export type ContractorFormField = keyof ContractorFormValues;

export type ContractorFormActionState = {
  contractorId?: string;
  formError?: string;
  duplicates?: ReturnType<typeof findPotentialContractorDuplicates>;
  duplicateConfirmation?: string;
  fieldErrors?: Partial<Record<ContractorFormField, string>>;
};

function getString(formData: FormData, field: string): string | undefined {
  const value = formData.get(field);
  return typeof value === "string" ? value : undefined;
}

function getLines(formData: FormData, field: string) {
  const value = getString(formData, field);
  return value === undefined ? undefined : [...new Set(value.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean))];
}

export function getContractorFormInput(formData: FormData) {
  const extended = formData.has("profile_present");
  const indexed = (field: string, index: number) => {
    const value = formData.getAll(field)[index];
    return typeof value === "string" ? value.trim() : "";
  };
  return {
    cooperation_status: getString(formData, "cooperation_status"),
    category: getString(formData, "category"),
    subcategory: getString(formData, "subcategory"),
    name: getString(formData, "name"),
    website_url: getString(formData, "website_url"),
    phone: getString(formData, "phone"),
    description: getString(formData, "description"),
    country_code: getString(formData, "country_code"),
    city: getString(formData, "city"),
    kind: getString(formData, "kind"),
    contact_source: getString(formData, "contact_source"),
    price_segment: getString(formData, "price_segment"),
    emails: getLines(formData, "emails"),
    brands: getLines(formData, "brands"),
    tags: getLines(formData, "tags"),
    contacts: extended ? formData.getAll("contact_name").map((_, index) => ({
      name: indexed("contact_name", index), position: indexed("contact_position", index),
      phone: indexed("contact_phone", index), email: indexed("contact_email", index),
    })).filter((contact) => Object.values(contact).some(Boolean)) : undefined,
    designer_resources: formData.has("designer_resources_present") ? formData.getAll("designer_resource") : undefined,
    external_links: extended ? formData.getAll("link_label").map((_, index) => ({
      label: indexed("link_label", index), url: indexed("link_url", index), kind: indexed("link_kind", index),
    })).filter((link) => link.label || link.url) : undefined,
  };
}
