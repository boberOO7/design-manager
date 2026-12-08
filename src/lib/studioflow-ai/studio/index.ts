import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { readContractorContacts, readContractorLinks } from "@/lib/contractor-profile";
import { getContractorRatingSummaries } from "@/data/queries/contractors";
import { defineDomainRead } from "../domain-tools";
import { MCP_CONFIDENTIAL_SCOPE } from "../scopes";
import { studioActions } from "./actions";
import {
  equipmentHistory, equipmentHistoryInput, feedbackTemplate, listContractors, listContractorsInput,
  listEquipment, listEquipmentInput, listOfficeAssignments, listOfficeAssignmentsInput,
  feedbackSummary, listSubmissions, listSubmissionsInput, listTemplates, listTemplatesInput, listWorkstations,
  listWorkstationsInput, submissionDetail, submissionDetailInput,
} from "./reads";

export const studioReads = [
  defineDomainRead({
    name: "list_contractors",
    title: "Contractor directory",
    description: "Search professional contractor profiles by name, category, country and counterparty type. Requires confidential access.",
    scope: MCP_CONFIDENTIAL_SCOPE,
    inputSchema: listContractorsInput,
    execute: (input) => listContractors(input),
  }),
  defineDomainRead({
    name: "contractor_detail",
    title: "Contractor profile",
    description: "Read a permitted contractor’s professional profile, contacts, resources, and rating. Use an ID from list_contractors.",
    scope: MCP_CONFIDENTIAL_SCOPE,
    inputSchema: z.strictObject({ contractorId: z.uuid() }),
    async execute({ contractorId }, actor) {
      const db = await createClient();
      const { data, error } = await db.from("contractors")
        .select("id,name,description,phone,website_url,cooperation_status,is_recommended,country_code,city,kind,emails,contacts,contact_source,price_segment,brands,tags,external_links,designer_resources,blacklist_reason,category:contractor_categories!inner(id,name),subcategory:contractor_subcategories!contractors_subcategory_category_fkey(id,name)")
        .eq("id", contractorId).eq("category.studio_id", actor.studioId).maybeSingle();
      if (error) throw new Error("Contractor unavailable");
      if (!data) return null;
      const [ratings, projects] = await Promise.all([
        getContractorRatingSummaries(actor.studioId, contractorId),
        db.from("contractor_projects").select("project:projects!inner(id,name)").eq("contractor_id", contractorId),
      ]);
      if (ratings.error || projects.error) throw new Error("Contractor profile unavailable");
      const rating = ratings.summaries.get(contractorId);
      return {
        id: data.id, name: data.name, description: data.description, phone: data.phone, website: data.website_url,
        status: data.cooperation_status, recommended: data.is_recommended,
        countryCode: data.country_code, city: data.city, kind: data.kind, emails: data.emails,
        contacts: readContractorContacts(data.contacts), links: readContractorLinks(data.external_links),
        contactSource: data.contact_source, priceSegment: data.price_segment, brands: data.brands, tags: data.tags,
        designerResources: data.designer_resources,
        blacklisted: Boolean(data.blacklist_reason),
        rating: rating ? { average: rating.average_score, count: rating.rating_count } : null,
        projects: projects.data.map(({ project }) => ({ ...project, href: `/projects/${project.id}?view=overview` })),
        category: data.category, subcategory: data.subcategory, href: `/contractors/${data.id}`,
      };
    },
  }),
  defineDomainRead({
    name: "list_equipment",
    title: "Equipment inventory",
    description: "Page equipment by name, model, asset tag, or lifecycle state. Includes open service IDs for complete_equipment_service. Administrator access required.",
    scope: MCP_CONFIDENTIAL_SCOPE,
    adminOnly: true,
    inputSchema: listEquipmentInput,
    execute: (input) => listEquipment(input),
  }),
  defineDomainRead({
    name: "list_workstations",
    title: "Workstations",
    description: "Page workstation inventory and current assignments. Administrator access required.",
    scope: MCP_CONFIDENTIAL_SCOPE,
    adminOnly: true,
    inputSchema: listWorkstationsInput,
    execute: (input) => listWorkstations(input),
  }),
  defineDomainRead({
    name: "equipment_history",
    title: "Equipment service history",
    description: "Page completed maintenance, repair, and upgrade records for equipment. Administrator access required.",
    scope: MCP_CONFIDENTIAL_SCOPE,
    adminOnly: true,
    inputSchema: equipmentHistoryInput,
    execute: (input) => equipmentHistory(input),
  }),
  defineDomainRead({
    name: "list_office_assignments",
    title: "Office assignments",
    description: "Page office work assignments visible to you, or the studio for administrators.",
    inputSchema: listOfficeAssignmentsInput,
    execute: (input, actor) => listOfficeAssignments(input, actor),
  }),
  defineDomainRead({
    name: "list_templates",
    title: "Project templates",
    description: "Page active project templates with stages, priorities, checklists, and dependencies. Administrator access required.",
    adminOnly: true,
    inputSchema: listTemplatesInput,
    execute: (input) => listTemplates(input),
  }),
  defineDomainRead({
    name: "feedback_template",
    title: "Survey template",
    description: "Read the published client survey template, its current draft, and revision. Administrator access required.",
    scope: MCP_CONFIDENTIAL_SCOPE,
    adminOnly: true,
    inputSchema: z.object({}),
    execute: () => feedbackTemplate(),
  }),
  defineDomainRead({
    name: "feedback_summary",
    title: "Client survey summary",
    description: "Read studio-wide canonical survey averages without response text, project IDs, or respondent-level records. Administrator access required.",
    scope: MCP_CONFIDENTIAL_SCOPE,
    adminOnly: true,
    inputSchema: z.object({}),
    execute: () => feedbackSummary(),
  }),
  defineDomainRead({
    name: "list_submissions",
    title: "Internal submissions",
    description: "Page visible internal requests, suggestions, and complaints without exposing author identifiers or private administrative notes.",
    scope: MCP_CONFIDENTIAL_SCOPE,
    inputSchema: listSubmissionsInput,
    execute: (input) => listSubmissions(input),
  }),
  defineDomainRead({
    name: "submission_detail",
    title: "Submission details",
    description: "Read a submission description. Anonymous records have no comments, and private administrative notes are omitted.",
    scope: MCP_CONFIDENTIAL_SCOPE,
    inputSchema: submissionDetailInput,
    execute: (input) => submissionDetail(input),
  }),
];

export { studioActions };
