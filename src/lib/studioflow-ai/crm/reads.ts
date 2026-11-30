import "server-only";

import { z } from "zod";
import type { DomainActor } from "../domain-tools";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { createClient } from "@/lib/supabase/server";
import { createLeadProposalSource } from "@/lib/crm-proposal";
import { leadProposalContextSchema, proposalCommercialTermsSchema } from "@/lib/proposal-commercial-terms";
import { proposalSnapshotSchema } from "@/lib/finance-proposal";
import { CRM_LEAD_STATUSES } from "@/lib/validation/crm";
import { getKyivDateOnly } from "@/lib/validation/project";
import { literalSearchPattern, readPageResult, readText } from "../reads/shared";
import { MCP_CRM_SCOPE } from "../scopes";
import { defineDomainRead } from "../domain-tools";

const page = z.object({
  limit: z.number().int().min(1).max(25).default(10),
  offset: z.number().int().min(0).max(5000).default(0),
});

export const crmLeadSearchInput = page.extend({
  query: z.string().trim().min(1).max(120).optional(),
  status: z.enum(CRM_LEAD_STATUSES).optional(),
  responsibleAdminId: z.uuid().optional(),
  source: z.string().trim().min(1).max(160).optional(),
  updatedSince: z.iso.datetime().optional(),
});

export const crmLeadDetailInput = z.object({ leadId: z.uuid() });

export const crmLeadHistoryInput = page.extend({ leadId: z.uuid() });

export const crmLeadProposalsInput = page.extend({ leadId: z.uuid() });

export const calculateLeadProposalInput = z.object({
  leadId: z.uuid(),
  terms: proposalCommercialTermsSchema,
});

async function authorizedCrm(actor: DomainActor) {
  const access = await resolveActiveStudioMembership();
  if (!actor.isAdmin || access.status !== "ACTIVE_STUDIO"
    || access.membership.system_role !== "admin"
    || access.membership.studio_id !== actor.studioId
    || access.membership.authenticatedUserId !== actor.userId) return null;
  return { membership: access.membership, client: await createClient() };
}

export async function searchCrmLeads(input: z.input<typeof crmLeadSearchInput>, actor: DomainActor) {
  const { limit, offset, query, status, responsibleAdminId, source, updatedSince } = crmLeadSearchInput.parse(input);
  const context = await authorizedCrm(actor);
  if (!context) return null;

  let request = context.client.from("crm_leads")
    .select("id,client_name,company,status,source,responsible_admin_id,first_contact_date,next_contact_at,updated_at,project_id", { count: "exact" })
    .eq("studio_id", context.membership.studio_id)
    .order("updated_at", { ascending: false }).order("id");
  if (status) request = request.eq("status", status);
  if (responsibleAdminId) request = request.eq("responsible_admin_id", responsibleAdminId);
  if (source) request = request.eq("source", source);
  if (updatedSince) request = request.gte("updated_at", updatedSince);
  if (query) {
    const pattern = literalSearchPattern(query).replaceAll("\\", "\\\\").replaceAll('"', '\\"');
    request = request.or(`client_name.ilike."${pattern}",company.ilike."${pattern}"`);
  }
  const result = await request.range(offset, offset + limit - 1);
  if (result.error || !result.data) throw new Error("Unable to search CRM leads.", { cause: result.error });
  return {
    ...readPageResult(result.data.map((lead) => ({
      id: lead.id,
      name: readText(lead.client_name, 120),
      company: readText(lead.company, 120),
      status: lead.status,
      source: readText(lead.source, 80),
      responsibleAdminId: lead.responsible_admin_id,
      firstContactDate: lead.first_contact_date,
      nextContactAt: lead.next_contact_at,
      updatedAt: lead.updated_at,
      linkedProjectId: lead.project_id,
      href: `/crm/leads?lead=${lead.id}`,
    })), { limit, offset }),
    total: result.count ?? result.data.length,
  };
}

export async function crmLeadDetail(input: z.input<typeof crmLeadDetailInput>, actor: DomainActor) {
  const { leadId } = crmLeadDetailInput.parse(input);
  const context = await authorizedCrm(actor);
  if (!context) return null;
  const result = await context.client.from("crm_leads")
    .select("id,client_name,company,email,phone,source,request_description,expected_project_type,expected_project_type_custom,city,site_address,country_code,approximate_area,budget_amount,budget_currency,first_contact_date,next_contact_at,last_contacted_at,status,invalid_reason,responsible_admin_id,project_id,updated_at")
    .eq("studio_id", context.membership.studio_id).eq("id", leadId).maybeSingle();
  if (result.error) throw new Error("Unable to load CRM lead.", { cause: result.error });
  if (!result.data) return null;
  const lead = result.data;
  const linkedProject = lead.project_id
    ? await context.client.from("projects").select("id,name,status")
      .eq("id", lead.project_id).eq("studio_id", context.membership.studio_id).maybeSingle()
    : null;
  if (linkedProject?.error) throw new Error("Unable to load the linked project.", { cause: linkedProject.error });
  return {
    id: lead.id,
    name: readText(lead.client_name, 200),
    company: readText(lead.company, 200),
    email: lead.email,
    phone: lead.phone,
    source: readText(lead.source, 160),
    requestDescription: readText(lead.request_description, 5000),
    expectedProjectType: lead.expected_project_type,
    expectedProjectTypeCustom: lead.expected_project_type_custom,
    city: lead.city,
    siteAddress: lead.site_address,
    countryCode: lead.country_code,
    approximateArea: lead.approximate_area,
    budget: lead.budget_amount === null ? null : { amount: lead.budget_amount, currency: lead.budget_currency },
    firstContactDate: lead.first_contact_date,
    nextContactAt: lead.next_contact_at,
    lastContactedAt: lead.last_contacted_at,
    status: lead.status,
    invalidReason: lead.invalid_reason,
    responsibleAdminId: lead.responsible_admin_id,
    linkedProjectId: lead.project_id,
    linkedProject: linkedProject?.data ? {
      id: linkedProject.data.id,
      name: readText(linkedProject.data.name, 240),
      status: linkedProject.data.status,
      href: `/projects/${linkedProject.data.id}`,
    } : null,
    updatedAt: lead.updated_at,
    href: `/crm/leads?lead=${lead.id}`,
    privacy: "Private internal notes are omitted.",
  };
}

export async function crmLeadHistory(input: z.input<typeof crmLeadHistoryInput>, actor: DomainActor) {
  const { leadId, limit, offset } = crmLeadHistoryInput.parse(input);
  const context = await authorizedCrm(actor);
  if (!context) return null;
  const result = await context.client.from("crm_lead_history")
    .select("id,event_type,previous_status,new_status,created_at,actor:profiles!crm_lead_history_actor_id_fkey(full_name),project:projects!crm_lead_history_project_id_fkey(name)", { count: "exact" })
    .eq("studio_id", context.membership.studio_id).eq("lead_id", leadId)
    .order("created_at", { ascending: false }).order("id", { ascending: false })
    .range(offset, offset + limit - 1);
  if (result.error || result.count === null || !result.data) throw new Error("Unable to load CRM history.", { cause: result.error });
  return {
    ...readPageResult(result.data.map((entry) => ({
      id: entry.id,
      type: entry.event_type,
      previousStatus: entry.previous_status,
      status: entry.new_status,
      createdAt: entry.created_at,
      actorName: readText(entry.actor?.full_name ?? null, 120),
      projectName: readText(entry.project?.name ?? null, 160),
    })), { limit, offset }),
    total: result.count,
  };
}

export async function crmLeadProposals(input: z.input<typeof crmLeadProposalsInput>, actor: DomainActor) {
  const { leadId, limit, offset } = crmLeadProposalsInput.parse(input);
  const context = await authorizedCrm(actor);
  if (!context) return null;
  const lead = await context.client.from("crm_leads").select("id")
    .eq("studio_id", context.membership.studio_id).eq("id", leadId).maybeSingle();
  if (lead.error) throw new Error("Unable to load proposal history.", { cause: lead.error });
  if (!lead.data) return null;
  const result = await context.client.from("crm_lead_proposals")
    .select("id,revision,created_at,snapshot", { count: "exact" })
    .eq("studio_id", context.membership.studio_id).eq("lead_id", leadId)
    .order("revision", { ascending: false }).range(offset, offset + limit - 1);
  if (result.error || result.count === null || !result.data) throw new Error("Unable to load proposal history.", { cause: result.error });
  return {
    ...readPageResult(result.data.map((entry) => {
      const snapshot = proposalSnapshotSchema.parse(entry.snapshot);
      return {
        id: entry.id,
        revision: entry.revision,
        createdAt: entry.created_at,
        projectNumber: snapshot.projectNumber,
        title: readText(snapshot.projectTitle, 160),
        currency: snapshot.currency,
        gross: snapshot.gross,
        status: "issued" as const,
        pdfHref: `/api/crm/leads/${leadId}/proposals?id=${entry.id}`,
      };
    }), { limit, offset }),
    total: result.count,
    href: `/crm/leads?lead=${leadId}`,
  };
}

export async function calculateLeadProposal(input: z.input<typeof calculateLeadProposalInput>, actor: DomainActor) {
  const { leadId, terms } = calculateLeadProposalInput.parse(input);
  const context = await authorizedCrm(actor);
  if (!context) return null;
  const [lead, studio, currencies, history] = await Promise.all([
    context.client.from("crm_leads").select("id,updated_at,company,client_name,phone,email,city,site_address,approximate_area,budget_currency")
      .eq("studio_id", context.membership.studio_id).eq("id", leadId).maybeSingle(),
    context.client.from("studios").select("website,email,phone,business_address,contact_person").eq("id", context.membership.studio_id).single(),
    context.client.from("finance_currencies").select("code,minor_units").order("code"),
    context.client.from("crm_lead_proposals").select("revision,snapshot").eq("studio_id", context.membership.studio_id).eq("lead_id", leadId).order("revision", { ascending: false }).limit(1),
  ]);
  if (lead.error || studio.error || currencies.error || history.error) throw new Error("Unable to load proposal calculation context.", { cause: lead.error ?? studio.error ?? currencies.error ?? history.error });
  if (!lead.data) return null;
  const currency = currencies.data.find((item) => item.code === terms.currency);
  if (!currency) throw new Error("The selected currency is unavailable.");
  const previous = history.data[0];
  const priorSnapshot = previous ? proposalSnapshotSchema.parse(previous.snapshot) : null;
  if (priorSnapshot && priorSnapshot.projectNumber !== terms.number) throw new Error("The proposal number cannot change after the first saved revision.");
  const source = createLeadProposalSource(lead.data, terms, currency, {
    website: studio.data.website ?? "",
    email: studio.data.email ?? "",
    phone: studio.data.phone ?? "",
    businessAddress: studio.data.business_address ?? "",
    contactPerson: studio.data.contact_person ?? "",
  }, (previous?.revision ?? 0) + 1, getKyivDateOnly());
  return {
    source,
    calculation: {
      projectNumber: source.projectNumber,
      title: source.projectTitle,
      currency: source.currency,
      pricing: source.pricing,
      gross: source.gross,
      vatAmount: source.vatAmount,
      rows: source.rows,
      revision: source.revision,
    },
    leadContext: leadProposalContextSchema.parse({
      title: lead.data.company || lead.data.client_name,
      area: lead.data.approximate_area?.toString() ?? "",
      currency: lead.data.budget_currency ?? "",
      terms,
      currencies: currencies.data,
    }),
    leadUpdatedAt: lead.data.updated_at,
  };
}

async function calculateLeadProposalSummary(input: z.input<typeof calculateLeadProposalInput>, actor: DomainActor) {
  const calculation = await calculateLeadProposal(input, actor);
  if (!calculation) return null;
  const source = calculation.source;
  if (source.schemaVersion !== 3) return null;
  return {
    leadId: source.leadId,
    client: source.clientName,
    title: source.projectTitle,
    projectNumber: source.projectNumber,
    revision: source.revision,
    calculatedOn: source.date,
    currency: source.currency,
    minorUnits: source.minorUnits,
    area: source.area,
    pricing: {
      listAmount: source.pricing?.listAmount ?? null,
      discountType: source.pricing?.discountType ?? null,
      discountValue: source.pricing?.discountValue ?? null,
      discountAmount: source.pricing?.discountAmount ?? null,
      agreedAmount: source.pricing?.agreedAmount ?? null,
      net: source.pricing?.net ?? null,
      vatRate: source.vatRate,
      vatAmount: source.vatAmount,
      gross: source.gross,
    },
    paymentSchedule: source.rows.map((row) => ({
      name: row.name,
      percentage: row.percentage,
      amount: row.gross,
      note: row.note,
    })),
    href: `/crm/leads?lead=${source.leadId}`,
    writeRequired: "Use create_lead_proposal to save this draft after StudioFlow approval.",
  };
}

export const crmReads = [
  defineDomainRead({
    name: "search_crm_leads",
    title: "Search CRM leads",
    description: "Search and filter StudioFlow CRM leads. This returns a small page of names, companies, statuses, and follow-up dates. It omits contact details and internal notes.",
    scope: MCP_CRM_SCOPE,
    adminOnly: true,
    inputSchema: crmLeadSearchInput,
    execute: searchCrmLeads,
  }),
  defineDomainRead({
    name: "crm_lead_detail",
    title: "CRM lead details",
    description: "Read an administrator-visible CRM lead and its approved contact and project fields. Private internal notes are omitted.",
    scope: MCP_CRM_SCOPE,
    adminOnly: true,
    inputSchema: crmLeadDetailInput,
    execute: crmLeadDetail,
  }),
  defineDomainRead({
    name: "crm_lead_history",
    title: "CRM lead history",
    description: "Page recorded creation and status changes for one visible CRM lead.",
    scope: MCP_CRM_SCOPE,
    adminOnly: true,
    inputSchema: crmLeadHistoryInput,
    execute: crmLeadHistory,
  }),
  defineDomainRead({
    name: "crm_lead_proposals",
    title: "Commercial proposals",
    description: "Page immutable proposal revisions for a visible lead. The PDF link uses the StudioFlow authenticated application.",
    scope: MCP_CRM_SCOPE,
    adminOnly: true,
    inputSchema: crmLeadProposalsInput,
    execute: crmLeadProposals,
  }),
  defineDomainRead({
    name: "calculate_lead_proposal",
    title: "Calculate a commercial proposal",
    description: "Calculate a no-write proposal draft using StudioFlow rates, currency precision, discounts, tax rules, and payment schedule logic.",
    scope: MCP_CRM_SCOPE,
    adminOnly: true,
    inputSchema: calculateLeadProposalInput,
    execute: calculateLeadProposalSummary,
  }),
];
