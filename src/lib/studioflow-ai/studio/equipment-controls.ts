import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import {
  completeEquipmentServiceSchema,
  startEquipmentServiceSchema,
} from "@/lib/validation/equipment";
import { defineDomainAction, type DomainAction, type DomainActor } from "../domain-tools";
import { MCP_CONFIDENTIAL_SCOPE } from "../scopes";

const workstationAssignmentSchema = z.strictObject({
  workstationId: z.uuid(),
  assignedEmployeeId: z.uuid().nullable(),
});

const workstationAssignment = defineDomainAction({
  name: "assign_workstation_employee",
  title: "Request a workstation employee assignment",
  adminOnly: true,
  scope: MCP_CONFIDENTIAL_SCOPE,
  endpoint: "POST /rest/v1/rpc/assign_mcp_workstation_employee",
  requestSchema: workstationAssignmentSchema,
  async prepare(request, actor) {
    const client = await createClient();
    const { data: workstation, error } = await client.from("workstations")
      .select("id,number,name,assigned_employee_id,updated_at")
      .eq("id", request.workstationId).eq("studio_id", actor.studioId).maybeSingle();
    if (error || !workstation) throw new Error("Workstation unavailable");

    const [currentEmployee, nextEmployee] = await Promise.all([
      workstation.assigned_employee_id
        ? activeEmployee(workstation.assigned_employee_id, actor)
        : Promise.resolve(null),
      request.assignedEmployeeId
        ? activeEmployee(request.assignedEmployeeId, actor)
        : Promise.resolve(null),
    ]);
    if ((workstation.assigned_employee_id && !currentEmployee) || (request.assignedEmployeeId && !nextEmployee)) {
      throw new Error("Active studio employee unavailable");
    }
    return {
      summary: `Assign workstation ${workstation.number} to ${nextEmployee?.full_name ?? "no employee"}`,
      fields: [
        { label: "Workstation", value: `${workstation.number}${workstation.name ? ` · ${workstation.name}` : ""}` },
        { label: "Current employee", value: currentEmployee?.full_name ?? "Unassigned" },
        { label: "New employee", value: nextEmployee?.full_name ?? "Unassigned" },
      ],
      snapshot: {
        updatedAt: workstation.updated_at,
        currentEmployeeId: workstation.assigned_employee_id,
        currentEmployeeName: currentEmployee?.full_name ?? null,
      },
    };
  },
  async execute(request, actor, context) {
    const snapshot = z.strictObject({
      updatedAt: z.iso.datetime({ offset: true }),
      currentEmployeeId: z.uuid().nullable(),
      currentEmployeeName: z.string().nullable(),
    }).safeParse(context.snapshot);
    if (!snapshot.success) return { status: "failed" as const };
    const client = await createClient();
    const { data, error } = await client.rpc("assign_mcp_workstation_employee");
    return error || !data
      ? { status: "failed" as const }
      : { status: "completed" as const, result: { id: data, workstationId: request.workstationId, assignedEmployeeId: request.assignedEmployeeId } };
  },
});

const startService = defineDomainAction({
  name: "start_equipment_service",
  title: "Request equipment service",
  adminOnly: true,
  scope: MCP_CONFIDENTIAL_SCOPE,
  endpoint: "POST /rest/v1/rpc/start_mcp_equipment_service",
  requestSchema: startEquipmentServiceSchema,
  async prepare(request, actor) {
    const client = await createClient();
    const { data, error } = await client.from("equipment")
      .select("id,display_name,asset_tag,lifecycle_state,updated_at")
      .eq("id", request.equipmentId).eq("studio_id", actor.studioId).maybeSingle();
    if (error || !data) throw new Error("Equipment unavailable");
    if (data.lifecycle_state === "in_service" || data.lifecycle_state === "retired") {
      throw new Error("Equipment cannot start service in its current state");
    }
    return {
      summary: `Start ${request.eventType.replaceAll("_", " ")} for ${data.display_name}`,
      fields: [
        { label: "Equipment", value: data.display_name ?? "Unnamed equipment" },
        { label: "Asset tag", value: data.asset_tag },
        { label: "Current state", value: data.lifecycle_state },
        { label: "Service type", value: request.eventType.replaceAll("_", " ") },
        { label: "Started", value: request.startedOn },
        { label: "Service provider", value: request.serviceProvider ?? "Not provided" },
        { label: "Notes", value: request.notes ?? "Not provided" },
      ],
      snapshot: { updatedAt: data.updated_at, lifecycleState: data.lifecycle_state },
    };
  },
  async execute(_request, _actor, context) {
    const snapshot = z.strictObject({ updatedAt: z.iso.datetime({ offset: true }), lifecycleState: z.enum(["active", "spare"]) }).safeParse(context.snapshot);
    if (!snapshot.success) return { status: "failed" as const };
    const client = await createClient();
    const { data, error } = await client.rpc("start_mcp_equipment_service");
    return error || !data ? { status: "failed" as const } : { status: "completed" as const, result: { id: data } };
  },
});

const completeService = defineDomainAction({
  name: "complete_equipment_service",
  title: "Request equipment service completion",
  adminOnly: true,
  scope: MCP_CONFIDENTIAL_SCOPE,
  endpoint: "POST /rest/v1/rpc/complete_mcp_equipment_service",
  requestSchema: completeEquipmentServiceSchema,
  async prepare(request, actor) {
    const client = await createClient();
    const { data: service, error } = await client.from("equipment_service_events")
      .select("id,equipment_id,event_type,started_on,completed_on,service_provider,started_notes,updated_at")
      .eq("id", request.serviceEventId).eq("studio_id", actor.studioId).maybeSingle();
    if (error || !service || service.completed_on) throw new Error("Open service event unavailable");
    const { data: equipment, error: equipmentError } = await client.from("equipment")
      .select("id,display_name,asset_tag,lifecycle_state,updated_at")
      .eq("id", service.equipment_id).eq("studio_id", actor.studioId).maybeSingle();
    if (equipmentError || !equipment || equipment.lifecycle_state !== "in_service") {
      throw new Error("Equipment service state unavailable");
    }
    return {
      summary: `Complete service for ${equipment.display_name}`,
      fields: [
        { label: "Equipment", value: equipment.display_name ?? "Unnamed equipment" },
        { label: "Asset tag", value: equipment.asset_tag },
        { label: "Service type", value: service.event_type.replaceAll("_", " ") },
        { label: "Started", value: service.started_on },
        { label: "Started notes", value: service.started_notes ?? "Not provided" },
        { label: "Service provider", value: service.service_provider ?? "Not provided" },
        { label: "Completed", value: request.completedOn },
        { label: "Return state", value: request.returnState },
        { label: "Cost", value: request.costAmount === null ? "Not provided" : `${request.costAmount} ${request.costCurrency}` },
        { label: "Completion notes", value: request.notes ?? "Not provided" },
      ],
      snapshot: {
        serviceUpdatedAt: service.updated_at,
        equipmentUpdatedAt: equipment.updated_at,
        equipmentId: equipment.id,
        serviceStartedOn: service.started_on,
        serviceEventType: service.event_type,
      },
    };
  },
  async execute(_request, _actor, context) {
    const snapshot = z.strictObject({
      serviceUpdatedAt: z.iso.datetime({ offset: true }),
      equipmentUpdatedAt: z.iso.datetime({ offset: true }),
      equipmentId: z.uuid(),
      serviceStartedOn: z.iso.date(),
      serviceEventType: z.string(),
    }).safeParse(context.snapshot);
    if (!snapshot.success) return { status: "failed" as const };
    const client = await createClient();
    const { data, error } = await client.rpc("complete_mcp_equipment_service");
    return error || !data ? { status: "failed" as const } : { status: "completed" as const, result: { id: data } };
  },
});

async function activeEmployee(userId: string, actor: DomainActor) {
  const client = await createClient();
  const { data, error } = await client.from("studio_members")
    .select("profile:profiles!studio_members_user_id_fkey!inner(full_name,is_active)")
    .eq("studio_id", actor.studioId).eq("user_id", userId).eq("is_active", true)
    .eq("profile.is_active", true).maybeSingle();
  if (error) throw new Error("Employee unavailable");
  return data?.profile ?? null;
}

export const equipmentControlActions: DomainAction[] = [workstationAssignment, startService, completeService];
