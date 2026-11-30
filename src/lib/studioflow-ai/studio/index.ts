import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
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
    description: "Search professional contractor profiles and categories. Requires confidential access.",
    scope: MCP_CONFIDENTIAL_SCOPE,
    inputSchema: listContractorsInput,
    execute: (input) => listContractors(input),
  }),
  defineDomainRead({
    name: "contractor_detail",
    title: "Contractor profile",
    description: "Read one permitted contractor's professional profile, category, phone and website. Use an ID from list_contractors.",
    scope: MCP_CONFIDENTIAL_SCOPE,
    inputSchema: z.strictObject({ contractorId: z.uuid() }),
    async execute({ contractorId }, actor) {
      const { data, error } = await (await createClient()).from("contractors")
        .select("id,name,description,phone,website_url,cooperation_status,is_recommended,category:contractor_categories!inner(id,name),subcategory:contractor_subcategories!contractors_subcategory_category_fkey(id,name)")
        .eq("id", contractorId).eq("category.studio_id", actor.studioId).maybeSingle();
      if (error) throw new Error("Contractor unavailable");
      if (!data) return null;
      return {
        id: data.id, name: data.name, description: data.description, phone: data.phone, website: data.website_url,
        status: data.cooperation_status, recommended: data.is_recommended,
        category: data.category, subcategory: data.subcategory, href: "/contractors",
      };
    },
  }),
  defineDomainRead({
    name: "list_equipment",
    title: "Equipment inventory",
    description: "Page equipment inventory by name, model, asset tag, or lifecycle state. Administrator access required.",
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
