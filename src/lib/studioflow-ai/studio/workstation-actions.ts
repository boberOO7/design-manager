import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { defineDomainAction, previewTextFields, type DomainAction, type DomainActor } from "../domain-tools";
import { MCP_CONFIDENTIAL_SCOPE } from "../scopes";

const uuid = z.uuid();
const workstationInput = z.strictObject({
  number: z.number().int().min(1).max(1_000_000),
  workstationType: z.enum(["office", "remote"]).default("office"),
  name: z.string().trim().min(1).max(120).nullable(),
  assignedEmployeeId: uuid.nullable(),
});
const createRequest = z.strictObject({ workstations: z.array(workstationInput).min(1).max(50) })
  .superRefine(({ workstations }, context) => {
    const numbers = new Set<number>();
    const employees = new Set<string>();
    workstations.forEach((workstation, index) => {
      if (numbers.has(workstation.number)) context.addIssue({ code: "custom", path: ["workstations", index, "number"], message: "duplicate_number" });
      numbers.add(workstation.number);
      if (workstation.assignedEmployeeId) {
        if (employees.has(workstation.assignedEmployeeId)) context.addIssue({ code: "custom", path: ["workstations", index, "assignedEmployeeId"], message: "duplicate_employee" });
        employees.add(workstation.assignedEmployeeId);
      }
    });
  });
const updateRequest = z.strictObject({
  workstationId: uuid,
  number: z.number().int().min(1).max(1_000_000),
  workstationType: z.enum(["office", "remote"]),
  name: z.string().trim().min(1).max(120).nullable(),
});

async function employeeNames(userIds: string[], actor: DomainActor, requireAll = true) {
  if (!userIds.length) return new Map<string, string | null>();
  const client = await createClient();
  const { data, error } = await client.from("studio_members")
    .select("user_id,profile:profiles!studio_members_user_id_fkey!inner(full_name,is_active)")
    .eq("studio_id", actor.studioId).eq("is_active", true).eq("profile.is_active", true).in("user_id", userIds);
  if (error) throw new Error("Active studio employees unavailable");
  const names = new Map((data ?? []).map((member) => [member.user_id, member.profile?.full_name ?? null]));
  if (requireAll && userIds.some((userId) => !names.has(userId))) throw new Error("Active studio employees unavailable");
  return names;
}

const createWorkstations = defineDomainAction({
  name: "create_workstations",
  title: "Create workstations",
  adminOnly: true,
  scope: MCP_CONFIDENTIAL_SCOPE,
  endpoint: "POST /rest/v1/rpc/create_mcp_workstations",
  requestSchema: createRequest,
  async prepare(request, actor) {
    const employees = [...new Set(request.workstations.flatMap((item) => item.assignedEmployeeId ? [item.assignedEmployeeId] : []))];
    const names = await employeeNames(employees, actor);
    const previewRows = request.workstations.map((item) => ({
      number: item.number,
      type: item.workstationType,
      name: item.name,
      assignedEmployeeId: item.assignedEmployeeId,
      assignedEmployeeName: item.assignedEmployeeId ? names.get(item.assignedEmployeeId) ?? null : null,
    }));
    return {
      summary: `Create ${request.workstations.length} workstation${request.workstations.length === 1 ? "" : "s"}`,
      fields: previewTextFields("Workstations", previewRows.map((item) =>
        `#${item.number} · ${item.type} · ${item.name ?? "Unnamed"} · ${item.assignedEmployeeId
          ? `${item.assignedEmployeeName ?? "Employee"} (${item.assignedEmployeeId})` : "Unassigned"}`,
      ).join("\n")),
      snapshot: { request: z.json().parse(request), employees: employees.map((userId) => ({ userId, fullName: names.get(userId) ?? null })) },
    };
  },
  async execute(request, actor, context) {
    const snapshot = z.strictObject({ request: z.json(), employees: z.array(z.strictObject({ userId: uuid, fullName: z.string().nullable() })) }).safeParse(context.snapshot);
    if (!actor.isAdmin || !snapshot.success) return { status: "failed" as const };
    const client = await createClient();
    const { data, error } = await client.rpc("create_mcp_workstations");
    const ids = z.array(uuid).min(1).max(50).safeParse(data);
    return error || !ids.success
      ? { status: "failed" as const }
      : { status: "completed" as const, result: { workstationIds: ids.data, count: ids.data.length } };
  },
});

const updateWorkstation = defineDomainAction({
  name: "update_workstation_metadata",
  title: "Update workstation metadata",
  adminOnly: true,
  scope: MCP_CONFIDENTIAL_SCOPE,
  endpoint: "POST /rest/v1/rpc/update_mcp_workstation_metadata",
  requestSchema: updateRequest,
  async prepare(request, actor) {
    const client = await createClient();
    const { data, error } = await client.from("workstations")
      .select("id,number,workstation_type,name,assigned_employee_id,updated_at")
      .eq("id", request.workstationId).eq("studio_id", actor.studioId).maybeSingle();
    if (error || !data) throw new Error("Workstation unavailable");
    const currentEmployee = data.assigned_employee_id
      ? await employeeNames([data.assigned_employee_id], actor, false)
      : new Map<string, string | null>();
    return {
      summary: `Update workstation #${data.number}`,
      fields: [
        { label: "Number", value: `${data.number} → ${request.number}` },
        { label: "Type", value: `${data.workstation_type} → ${request.workstationType}` },
        { label: "Name", value: `${data.name ?? "Unnamed"} → ${request.name ?? "Unnamed"}` },
        { label: "Employee assignment", value: data.assigned_employee_id
          ? `Unchanged: ${currentEmployee.get(data.assigned_employee_id) ?? "Employee"} (${data.assigned_employee_id})`
          : "Unchanged: Unassigned" },
      ],
      snapshot: {
        updatedAt: data.updated_at,
        current: { number: data.number, workstationType: data.workstation_type, name: data.name, assignedEmployeeId: data.assigned_employee_id },
        request: z.json().parse(request),
      },
    };
  },
  async execute(request, actor, context) {
    const snapshot = z.strictObject({
      updatedAt: z.iso.datetime({ offset: true }),
      current: z.strictObject({ number: z.number().int(), workstationType: z.enum(["office", "remote"]), name: z.string().nullable(), assignedEmployeeId: uuid.nullable() }),
      request: z.json(),
    }).safeParse(context.snapshot);
    if (!actor.isAdmin || !snapshot.success) return { status: "failed" as const };
    const { data, error } = await (await createClient()).rpc("update_mcp_workstation_metadata");
    const result = uuid.safeParse(data);
    return error || !result.success
      ? { status: "failed" as const }
      : { status: "completed" as const, result: { id: result.data, workstationId: request.workstationId } };
  },
});

export const workstationActions: DomainAction[] = [createWorkstations, updateWorkstation];
