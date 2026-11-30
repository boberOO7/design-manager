import { z } from "zod";
import { parseCrmBudgetInput } from "@/lib/crm-budget";
import { resolveCrmFollowUpAt } from "@/lib/crm";
import { normalizePhoneForCountry } from "@/lib/ukrainian-phone";
import {
  crmLeadBaseSchema,
  resolveCrmLeadSourceValue,
  validateCrmLeadPhone,
} from "@/lib/validation/crm";

const { internal_notes: omittedInternalNotes, ...crmLeadWriteShape } = crmLeadBaseSchema.shape;
void omittedInternalNotes;
export const crmLeadWriteInput = z.object(crmLeadWriteShape).strict().superRefine(validateCrmLeadPhone);
export type CrmLeadWriteInput = z.infer<typeof crmLeadWriteInput>;

export type CrmLeadLegacyFields = {
  country: string | null;
  country_code: string | null;
  budget_note: string | null;
  budget_amount: number | null;
  budget_currency: string | null;
};

export type CrmLeadWriteRecord = {
  client_name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  source: string | null;
  request_description: string | null;
  expected_project_type: string | null;
  expected_project_type_custom: string | null;
  city: string | null;
  site_address: string | null;
  city_geonames_id: number | null;
  country: string | null;
  country_code: string | null;
  approximate_area: number | null;
  budget_amount: number | null;
  budget_currency: "UAH" | "USD" | "EUR" | "PLN" | null;
  budget_note: string | null;
  responsible_admin_id: string | null;
  first_contact_date: string;
  next_contact_at: string | null;
};

export const crmLeadWriteRecordSchema = z.strictObject({
  client_name: z.string(),
  company: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  source: z.string().nullable(),
  request_description: z.string().nullable(),
  expected_project_type: z.string().nullable(),
  expected_project_type_custom: z.string().nullable(),
  city: z.string().nullable(),
  site_address: z.string().nullable(),
  city_geonames_id: z.number().nullable(),
  country: z.string().nullable(),
  country_code: z.string().nullable(),
  approximate_area: z.number().nullable(),
  budget_amount: z.number().nullable(),
  budget_currency: z.enum(["UAH", "USD", "EUR", "PLN"]).nullable(),
  budget_note: z.string().nullable(),
  responsible_admin_id: z.uuid().nullable(),
  first_contact_date: z.iso.date(),
  next_contact_at: z.iso.datetime().nullable(),
  status: z.enum(["new", "contacted", "discussion", "proposal", "won", "lost", "invalid"]).optional(),
});

export const crmLeadInsertRecordSchema = crmLeadWriteRecordSchema.extend({ studio_id: z.uuid() });

export function buildCrmLeadWriteRecord(
  value: Omit<CrmLeadWriteInput, "internal_notes">,
  legacy: CrmLeadLegacyFields | null,
  options: { includeStatus?: boolean; internalNotes?: string } = {},
) {
  const budget = value.budget_amount ? parseCrmBudgetInput(value.budget_amount, value.budget_currency) : null;
  if (value.budget_amount && !budget) return { error: "invalid_budget" as const };

  const preservesLegacyCountry = value.country_code === "__legacy__"
    && Boolean(legacy?.country) && legacy?.country_code === null;
  if (value.country_code === "__legacy__" && !preservesLegacyCountry) return { error: "invalid_country" as const };

  const preservesLegacyBudget = value.budget_amount === ""
    && legacy?.budget_amount === null && legacy?.budget_currency === null && Boolean(legacy?.budget_note);
  const nullable = (item: string) => item || null;
  return {
    record: {
      client_name: value.client_name,
      company: nullable(value.company),
      email: nullable(value.email),
      phone: nullable(normalizePhoneForCountry(value.phone, value.country_code)),
      source: nullable(resolveCrmLeadSourceValue(value.source, value.source_custom)),
      request_description: nullable(value.request_description),
      expected_project_type: nullable(value.expected_project_type),
      expected_project_type_custom: value.expected_project_type === "other" ? nullable(value.expected_project_type_custom) : null,
      city: nullable(value.city),
      site_address: nullable(value.site_address),
      city_geonames_id: value.city_geonames_id === "" ? null : value.city_geonames_id,
      country: preservesLegacyCountry ? legacy?.country ?? null : null,
      country_code: value.country_code === "__legacy__" ? null : value.country_code,
      approximate_area: value.approximate_area === "" ? null : value.approximate_area,
      budget_amount: budget?.amount ?? null,
      budget_currency: budget?.currency ?? null,
      budget_note: preservesLegacyBudget ? legacy?.budget_note ?? null : null,
      responsible_admin_id: nullable(value.responsible_admin_id),
      first_contact_date: value.first_contact_date,
      next_contact_at: resolveCrmFollowUpAt(value.next_contact_date, value.next_contact_time),
      ...(options.includeStatus ? { status: value.status } : {}),
      ...(options.internalNotes !== undefined ? { internal_notes: nullable(options.internalNotes) } : {}),
    },
  };
}
