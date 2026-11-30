import "server-only";

import { z } from "zod";
import { resolveCrmFollowUpAt } from "@/lib/crm";
import { createClient } from "@/lib/supabase/server";
import { CRM_LEAD_INVALID_REASONS, CRM_LEAD_STATUSES } from "@/lib/validation/crm";
import { defineDomainAction } from "../domain-tools";
import { MCP_CRM_SCOPE } from "../scopes";
import {
  buildCrmLeadWriteRecord, crmLeadInsertRecordSchema, crmLeadWriteInput, crmLeadWriteRecordSchema,
  type CrmLeadLegacyFields,
} from "./lead-write";

const updateLeadInput = z.strictObject({ leadId: z.uuid(), lead: crmLeadWriteInput });
const leadStatusInput = z.strictObject({
  leadId: z.uuid(),
  status: z.enum(CRM_LEAD_STATUSES),
  invalidReason: z.enum(CRM_LEAD_INVALID_REASONS).nullable().optional(),
});
const leadFollowUpInput = z.discriminatedUnion("action", [
  z.strictObject({ leadId: z.uuid(), action: z.literal("complete") }),
  z.strictObject({ leadId: z.uuid(), action: z.literal("cancel") }),
  z.strictObject({ leadId: z.uuid(), action: z.literal("schedule"), date: z.iso.date(), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) }),
]);

const leadWriteColumns = "id,studio_id,client_name,company,email,phone,source,request_description,expected_project_type,expected_project_type_custom,city,site_address,city_geonames_id,country,country_code,approximate_area,budget_amount,budget_currency,budget_note,responsible_admin_id,first_contact_date,next_contact_at,last_contacted_at,status,invalid_reason,updated_at";

async function loadLead(leadId: string, studioId: string) {
  const client = await createClient();
  const { data, error } = await client.from("crm_leads").select(leadWriteColumns)
    .eq("id", leadId).eq("studio_id", studioId).maybeSingle();
  if (error || !data) throw new Error("The CRM lead is unavailable.");
  return { client, lead: data };
}

function leadPreviewFields(record: object) {
  const values = new Map(Object.entries(record));
  const fields: Array<[string, unknown]> = [
    ["Client", values.get("client_name")],
    ["Company", values.get("company")],
    ["Email", values.get("email")],
    ["Phone", values.get("phone")],
    ["Status", values.get("status")],
    ["Project type", values.get("expected_project_type_custom") ?? values.get("expected_project_type")],
    ["Area", values.get("approximate_area") === null ? null : `${values.get("approximate_area")} m²`],
    ["Budget", values.get("budget_amount") === null ? null : `${values.get("budget_amount")} ${values.get("budget_currency")}`],
    ["Responsible administrator", values.get("responsible_admin_id")],
    ["First contact", values.get("first_contact_date")],
    ["Next contact", values.get("next_contact_at")],
  ] as const;
  return fields
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .map(([label, value]) => ({ label, value: String(value) }));
}

const createLeadAction = defineDomainAction({
  name: "create_crm_lead",
  title: "Create a CRM lead",
  description: "Prepare a new StudioFlow CRM lead with normalized contact, project, budget, and follow-up fields. Requires approval.",
  scope: MCP_CRM_SCOPE,
  adminOnly: true,
  endpoint: "POST /rest/v1/crm_leads",
  requestSchema: crmLeadWriteInput,
  async prepare(input, actor) {
    const built = buildCrmLeadWriteRecord(input, null, { includeStatus: true });
    if ("error" in built) throw new Error("The CRM lead fields are invalid.");
    const record = crmLeadInsertRecordSchema.parse({ ...built.record, studio_id: actor.studioId });
    return {
      summary: `Create CRM lead “${input.client_name}”`,
      fields: leadPreviewFields(record),
      snapshot: { record },
    };
  },
  async execute(_input, _actor, context) {
    const snapshot = z.strictObject({ record: crmLeadInsertRecordSchema }).parse(context.snapshot);
    const client = await createClient();
    const { data, error } = await client.from("crm_leads").insert(snapshot.record).select("id,status,updated_at").single();
    if (error || !data) return { status: error ? "failed" as const : "uncertain" as const };
    return { status: "completed" as const, result: { leadId: data.id, status: data.status, updatedAt: data.updated_at, href: `/crm/leads?lead=${data.id}` } };
  },
});

const updateLeadAction = defineDomainAction({
  name: "update_crm_lead",
  title: "Update a CRM lead",
  description: "Edit the approved operational and contact fields of an existing CRM lead. Private internal notes remain untouched. Requires approval.",
  scope: MCP_CRM_SCOPE,
  adminOnly: true,
  endpoint: "PATCH /rest/v1/crm_leads",
  requestSchema: updateLeadInput,
  async prepare(input, actor) {
    const { lead } = await loadLead(input.leadId, actor.studioId);
    const legacy: CrmLeadLegacyFields = {
      country: lead.country,
      country_code: lead.country_code,
      budget_note: lead.budget_note,
      budget_amount: lead.budget_amount,
      budget_currency: lead.budget_currency,
    };
    const built = buildCrmLeadWriteRecord(input.lead, legacy);
    if ("error" in built) throw new Error("The CRM lead fields are invalid.");
    const previous = Object.fromEntries(Object.entries(lead));
    const changed = Object.entries(built.record).filter(([key, value]) => previous[key] !== value);
    const labelByColumn: Record<string, string> = {
      client_name: "Client", company: "Company", email: "Email", phone: "Phone", source: "Source",
      request_description: "Request", expected_project_type: "Project type", expected_project_type_custom: "Project type",
      city: "City", site_address: "Site address", country: "Country", country_code: "Country code",
      approximate_area: "Area", budget_amount: "Budget amount", budget_currency: "Budget currency",
      responsible_admin_id: "Responsible administrator", first_contact_date: "First contact", next_contact_at: "Next contact",
    };
    return {
      summary: `Update CRM lead “${input.lead.client_name}”`,
      fields: changed.map(([key, value]) => ({ label: labelByColumn[key] ?? key, value: value === null ? "Clear" : String(value) }))
        .concat([{ label: "Internal notes", value: "Kept private and unchanged" }]),
      snapshot: { record: built.record, updatedAt: lead.updated_at, previousStatus: lead.status },
    };
  },
  async execute(input, actor, context) {
    const snapshot = z.strictObject({
      record: crmLeadWriteRecordSchema, updatedAt: z.string(), previousStatus: z.enum(CRM_LEAD_STATUSES),
    }).parse(context.snapshot);
    const client = await createClient();
    const { data, error } = await client.from("crm_leads").update(snapshot.record)
      .eq("id", input.leadId).eq("studio_id", actor.studioId).eq("updated_at", snapshot.updatedAt)
      .select("id,status,updated_at").maybeSingle();
    if (error || !data) return { status: "failed" as const };
    return { status: "completed" as const, result: { leadId: data.id, status: data.status, updatedAt: data.updated_at, href: `/crm/leads?lead=${data.id}` } };
  },
});

const updateLeadStatusAction = defineDomainAction({
  name: "update_crm_lead_status",
  title: "Change a CRM lead status",
  description: "Change a lead's pipeline status using StudioFlow's invalid-lead and follow-up rules. Requires approval.",
  scope: MCP_CRM_SCOPE,
  adminOnly: true,
  endpoint: "PATCH /rest/v1/crm_leads",
  requestSchema: leadStatusInput,
  async prepare(input, actor) {
    const { lead } = await loadLead(input.leadId, actor.studioId);
    if (input.status === "invalid" && !input.invalidReason) throw new Error("Choose a reason for an invalid lead.");
    const invalidReason = input.status === "invalid" ? input.invalidReason ?? null : null;
    return {
      summary: `Change “${lead.client_name}” from ${lead.status} to ${input.status}`,
      fields: [
        { label: "Lead", value: lead.client_name },
        { label: "Previous status", value: lead.status },
        { label: "New status", value: input.status },
        ...(input.status === "invalid" ? [{ label: "Invalid reason", value: invalidReason ?? "Not specified" }] : []),
        ...(input.status === "invalid" && lead.next_contact_at ? [{ label: "Follow-up", value: "Will be cleared" }] : []),
      ],
      snapshot: { updatedAt: lead.updated_at, status: lead.status, invalidReason: lead.invalid_reason, nextContactAt: lead.next_contact_at },
    };
  },
  async execute(input, actor, context) {
    const snapshot = z.strictObject({ updatedAt: z.string(), status: z.enum(CRM_LEAD_STATUSES), invalidReason: z.string().nullable(), nextContactAt: z.string().nullable() }).parse(context.snapshot);
    const client = await createClient();
    const { data, error } = await client.from("crm_leads").update({
      status: input.status,
      invalid_reason: input.status === "invalid" ? input.invalidReason ?? null : null,
      ...(input.status === "invalid" ? { next_contact_at: null } : {}),
    }).eq("id", input.leadId).eq("studio_id", actor.studioId).eq("updated_at", snapshot.updatedAt)
      .eq("status", snapshot.status).select("id,status,invalid_reason,next_contact_at,last_contacted_at").maybeSingle();
    if (error || !data) return { status: "failed" as const };
    return { status: "completed" as const, result: { leadId: data.id, status: data.status, nextContactAt: data.next_contact_at } };
  },
});

const updateLeadFollowUpAction = defineDomainAction({
  name: "update_crm_lead_follow_up",
  title: "Update a CRM lead follow-up",
  description: "Schedule, cancel, or complete a CRM lead follow-up in StudioFlow's Europe/Kyiv time zone. Requires approval.",
  scope: MCP_CRM_SCOPE,
  adminOnly: true,
  endpoint: "PATCH /rest/v1/crm_leads",
  requestSchema: leadFollowUpInput,
  async prepare(input, actor) {
    const { lead } = await loadLead(input.leadId, actor.studioId);
    const nextContactAt = input.action === "schedule" ? resolveCrmFollowUpAt(input.date, input.time) : null;
    if (input.action === "schedule" && lead.status === "invalid") throw new Error("An invalid lead cannot have an active follow-up.");
    return {
      summary: `${input.action === "schedule" ? "Schedule" : input.action === "complete" ? "Complete" : "Cancel"} follow-up for “${lead.client_name}”`,
      fields: [
        { label: "Lead", value: lead.client_name },
        { label: "Current follow-up", value: lead.next_contact_at ?? "None" },
        { label: "New follow-up", value: input.action === "schedule" ? nextContactAt ?? "Unavailable" : "None" },
        ...(input.action === "complete" ? [{ label: "Last contacted", value: "Time of approval" }] : []),
      ],
      snapshot: {
        updatedAt: lead.updated_at,
        status: lead.status,
        currentNextContactAt: lead.next_contact_at,
        nextContactAt,
        currentLastContactedAt: lead.last_contacted_at,
      },
    };
  },
  async execute(input, actor, context) {
    const snapshot = z.strictObject({
      updatedAt: z.string(), status: z.enum(CRM_LEAD_STATUSES),
      currentNextContactAt: z.string().nullable(), nextContactAt: z.string().nullable(),
      currentLastContactedAt: z.string().nullable(),
    }).parse(context.snapshot);
    const client = await createClient();
    const update = {
      next_contact_at: input.action === "schedule" ? resolveCrmFollowUpAt(input.date, input.time) : null,
    };
    let query = client.from("crm_leads").update(update)
      .eq("id", input.leadId).eq("studio_id", actor.studioId).eq("updated_at", snapshot.updatedAt)
      .eq("status", snapshot.status);
    query = snapshot.currentNextContactAt === null
      ? query.is("next_contact_at", null)
      : query.eq("next_contact_at", snapshot.currentNextContactAt);
    query = snapshot.currentLastContactedAt === null
      ? query.is("last_contacted_at", null)
      : query.eq("last_contacted_at", snapshot.currentLastContactedAt);
    if (input.action === "schedule") query = query.neq("status", "invalid");
    const { data, error } = await query.select("id,next_contact_at,last_contacted_at").maybeSingle();
    if (error || !data) return { status: "failed" as const };
    return { status: "completed" as const, result: { leadId: data.id, nextContactAt: data.next_contact_at, lastContactedAt: data.last_contacted_at } };
  },
});

export const crmLeadActions = [createLeadAction, updateLeadAction, updateLeadStatusAction, updateLeadFollowUpAction];
