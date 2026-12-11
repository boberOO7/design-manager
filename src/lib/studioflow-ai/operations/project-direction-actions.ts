import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { directionKindSchema, directionStatusSchema } from "@/lib/work-directions";
import { areaComponentsSchema, directionEquivalentArea } from "@/lib/work-direction-components";
import { templateStageNamesSchema, templateStageProgressMethodsSchema } from "@/lib/project-templates";
import { defineDomainAction, previewTextFields, type DomainAction, type DomainActor } from "../domain-tools";

const id = z.uuid();
const valuesSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  areaM2: z.number().finite().positive(),
  coefficient: z.number().finite().positive(),
  areaComponents: areaComponentsSchema.nullable(),
  startDate: z.iso.date().nullable(),
  dueDate: z.iso.date().nullable(),
  kind: directionKindSchema.nullable(),
}).refine((value) => !value.startDate || !value.dueDate || value.startDate <= value.dueDate);

const createRequest = z.strictObject({
  projectId: id,
  ...valuesSchema.shape,
  stageNames: templateStageNamesSchema,
});
const updateRequest = z.strictObject({ projectId: id, directionId: id, ...valuesSchema.shape });
const reorderRequest = z.strictObject({ projectId: id, directionId: id, move: z.enum(["up", "down"]) });
const statusRequest = z.strictObject({ projectId: id, directionId: id, status: directionStatusSchema });

const projectSchema = z.strictObject({
  id,
  name: z.string(),
  studio_id: id,
  status: z.string(),
  archived_at: z.string().nullable(),
  stage_configuration_version: z.number().int().nonnegative(),
  total_area_m2: z.number(),
});

async function readProject(projectId: string, actor: DomainActor) {
  const client = await createClient();
  const { data, error } = await client.from("projects")
    .select("id,name,studio_id,status,archived_at,stage_configuration_version,total_area_m2")
    .eq("id", projectId).eq("studio_id", actor.studioId).maybeSingle();
  const project = projectSchema.safeParse(data);
  if (error || !project.success || !actor.isAdmin) throw new Error("Project work direction unavailable");
  if (project.data.status === "archived" || project.data.archived_at !== null) throw new Error("Archived projects are read-only");
  return { client, project: project.data };
}

const directionSchema = z.strictObject({
  id,
  name: z.string().nullable(),
  display_order: z.number().int(),
  area_m2: z.number(),
  complexity_coefficient: z.number(),
  area_components: z.json().nullable(),
  equivalent_area_m2: z.number().nullable(),
  start_date: z.iso.date().nullable(),
  due_date: z.iso.date().nullable(),
  kind: z.string().nullable(),
  status: directionStatusSchema,
  is_default: z.boolean(),
});

async function directionsForProject(projectId: string) {
  const client = await createClient();
  const { data, error } = await client.from("project_work_directions")
    .select("id,name,display_order,area_m2,complexity_coefficient,area_components,equivalent_area_m2,start_date,due_date,kind,status,is_default")
    .eq("project_id", projectId).order("display_order").order("id");
  const directions = z.array(directionSchema).safeParse(data);
  if (error || !directions.success) throw new Error("Project work directions unavailable");
  return directions.data;
}

async function prepareCreate(request: z.infer<typeof createRequest>, actor: DomainActor) {
  const { client, project } = await readProject(request.projectId, actor);
  if (project.status === "completed") throw new Error("Completed projects are read-only");
  const [stagesResult, presetResult] = await Promise.all([
    client.from("project_task_stage_columns").select("display_order")
      .eq("project_id", request.projectId),
    request.kind
      ? client.from("studio_direction_presets").select("version,stage_progress_methods")
        .eq("studio_id", actor.studioId).eq("kind", request.kind).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (stagesResult.error || !stagesResult.data || presetResult.error) throw new Error("Project stage setup unavailable");
  const presetMethods = presetResult.data
    ? templateStageProgressMethodsSchema.parse(presetResult.data.stage_progress_methods)
    : {};
  const progressMethods = {
    stage_1: presetMethods.stage_1 ?? "equal",
    stage_2: presetMethods.stage_2 ?? "equal",
    stage_3: presetMethods.stage_3 ?? "equal",
    stage_4: "equal",
  } as const;
  const stageKinds = { stage_1: "work", stage_2: "work", stage_3: "work", stage_4: "additional" } as const;
  const isFacade = request.kind === "facade";
  const productivityRoles = {
    stage_1: "initial",
    stage_2: isFacade ? "final" : "visualization",
    stage_3: isFacade ? "visualization" : "final",
    stage_4: "none",
  } as const;
  const stageWeights = { stage_1: 1, stage_2: 2, stage_3: 2, stage_4: 1 } as const;
  const startOrder = Math.max(0, ...stagesResult.data.map((row) => row.display_order)) + 1;
  const newStages = (["stage_1", "stage_2", "stage_3", "stage_4"] as const).map((stage, index) => ({
    sourceStage: stage,
    label: `Stage ${index + 1}`,
    displayName: request.stageNames[stage] ?? stage,
    displayOrder: startOrder + index,
    kind: stageKinds[stage],
    progressWeight: stageWeights[stage],
    productivityRole: productivityRoles[stage],
    progressMethod: progressMethods[stage],
  }));
  return {
    summary: `Create ${request.name} work direction in ${project.name}`,
    fields: [
      { label: "Project", value: project.name },
      { label: "Direction name", value: request.name },
      { label: "Kind", value: request.kind ?? "Not set" },
      { label: "Area", value: `${request.areaM2} m²` },
      { label: "Complexity coefficient", value: String(request.coefficient) },
      { label: "Equivalent area", value: `${directionEquivalentArea({ area_m2: request.areaM2, complexity_coefficient: request.coefficient, area_components: request.areaComponents })} m²` },
      { label: "Start date", value: request.startDate ?? "Not set" },
      { label: "Due date", value: request.dueDate ?? "Not set" },
      ...previewTextFields("Area components", request.areaComponents ? JSON.stringify(request.areaComponents) : "None"),
      ...previewTextFields("New stage configuration", newStages.map((stage) =>
        `${stage.label}: ${stage.displayName} · ${stage.kind} · order ${stage.displayOrder} · weight ${stage.progressWeight} · ${stage.productivityRole} · ${stage.progressMethod}`,
      ).join("\n")),
      { label: "Stage identifiers", value: "Generated by StudioFlow" },
      { label: "Template task effect", value: "No template tasks will be created" },
      { label: "Project configuration version", value: `${project.stage_configuration_version} → ${project.stage_configuration_version + 1}` },
    ],
    snapshot: {
      projectVersion: project.stage_configuration_version,
      request: z.json().parse(request),
      stageNames: request.stageNames,
      newStages,
      presetVersion: presetResult.data?.version ?? null,
      presetMethods: presetResult.data ? progressMethods : null,
    },
  };
}

async function prepareUpdate(request: z.infer<typeof updateRequest>, actor: DomainActor) {
  const { project } = await readProject(request.projectId, actor);
  if (project.status === "completed") throw new Error("Completed projects are read-only");
  const directions = await directionsForProject(request.projectId);
  const current = directions.find((direction) => direction.id === request.directionId);
  if (!current) throw new Error("Project work direction unavailable");
  let projectAreaEffect: { before: number; after: number } | null = null;
  if (current.area_m2 !== request.areaM2) {
    const { data: stageRows, error } = await (await createClient()).from("project_task_stage_columns")
      .select("stage,progress_method").eq("project_id", request.projectId).eq("direction_id", current.id);
    if (error || !stageRows) throw new Error("Work direction allocation unavailable");
    const areaStages = stageRows.filter((stage) => stage.progress_method === "area").map((stage) => stage.stage);
    if (areaStages.length) {
      const client = await createClient();
      const { data: allocatedTasks, error: taskError } = await client.from("tasks")
        .select("completed_area_m2,status").eq("project_id", request.projectId).in("stage", areaStages);
      if (taskError || !allocatedTasks) throw new Error("Work direction allocation unavailable");
      const allocated = allocatedTasks.filter((task) => task.status !== "cancelled")
        .reduce((sum, task) => sum + (task.completed_area_m2 ?? 0), 0);
      if (allocated > request.areaM2) throw new Error("The new area is below area already allocated to tasks");
    }
  }
  if (current.is_default && directions.length === 1 && current.area_m2 !== request.areaM2
    && project.total_area_m2 !== request.areaM2) {
    projectAreaEffect = { before: project.total_area_m2, after: request.areaM2 };
  }

  const changed = [
    ["Name", current.name, request.name],
    ["Area", current.area_m2, request.areaM2],
    ["Complexity coefficient", current.complexity_coefficient, request.coefficient],
    ["Area components", current.area_components, request.areaComponents],
    ["Start date", current.start_date, request.startDate],
    ["Due date", current.due_date, request.dueDate],
    ["Kind", current.kind, request.kind],
  ].filter(([, before, after]) => JSON.stringify(before) !== JSON.stringify(after));
  if (!changed.length) throw new Error("The requested work direction values are already saved");
  const currentEquivalentArea = current.equivalent_area_m2
    ?? directionEquivalentArea({ area_m2: current.area_m2, complexity_coefficient: current.complexity_coefficient, area_components: current.area_components });
  const updatedEquivalentArea = directionEquivalentArea({ area_m2: request.areaM2, complexity_coefficient: request.coefficient, area_components: request.areaComponents });
  return {
    summary: `Update ${current.name ?? current.kind ?? "work direction"} in ${project.name}`,
    fields: [
      { label: "Project", value: project.name },
      { label: "Direction", value: current.name ?? current.kind ?? current.id },
      ...changed.map(([label, before, after]) => ({ label: String(label), value: `${JSON.stringify(before)} → ${JSON.stringify(after)}` })),
      { label: "Equivalent area", value: `${currentEquivalentArea} m² → ${updatedEquivalentArea} m²` },
      ...(projectAreaEffect ? [{ label: "Project total area", value: `${projectAreaEffect.before} m² → ${projectAreaEffect.after} m² (single default direction)` }] : []),
      { label: "Project configuration version", value: `${project.stage_configuration_version} → ${project.stage_configuration_version + 1}` },
    ],
    snapshot: {
      projectVersion: project.stage_configuration_version,
      request: z.json().parse(request),
      directionId: current.id,
      current: {
        name: current.name,
        areaM2: current.area_m2,
        coefficient: current.complexity_coefficient,
        areaComponents: current.area_components,
        startDate: current.start_date,
        dueDate: current.due_date,
        kind: current.kind,
        status: current.status,
        isDefault: current.is_default,
      },
      equivalentAreaM2: updatedEquivalentArea,
      projectAreaEffect,
    },
  };
}

async function prepareReorder(request: z.infer<typeof reorderRequest>, actor: DomainActor) {
  const { project } = await readProject(request.projectId, actor);
  const directions = await directionsForProject(request.projectId);
  const index = directions.findIndex((direction) => direction.id === request.directionId);
  if (index < 0) throw new Error("Project work direction unavailable");
  const current = directions[index]!;
  const neighbor = request.move === "up"
    ? directions.filter((direction) => direction.id !== current.id
      && (direction.display_order < current.display_order || (direction.display_order === current.display_order && direction.id < current.id)))
      .sort((a, b) => b.display_order - a.display_order || a.id.localeCompare(b.id))[0]
    : directions.filter((direction) => direction.id !== current.id
      && (direction.display_order > current.display_order || (direction.display_order === current.display_order && direction.id > current.id)))
      .sort((a, b) => a.display_order - b.display_order || a.id.localeCompare(b.id))[0];
  if (!neighbor) throw new Error(`This direction is already at the ${request.move === "up" ? "top" : "bottom"}`);
  return {
    summary: `Move ${current.name ?? current.kind ?? "work direction"} ${request.move}`,
    fields: [
      { label: "Project", value: project.name },
      { label: "Direction moved", value: `${current.name ?? current.kind ?? current.id}: ${current.display_order} → ${neighbor.display_order}` },
      { label: "Direction displaced", value: `${neighbor.name ?? neighbor.kind ?? neighbor.id}: ${neighbor.display_order} → ${current.display_order}` },
      { label: "Project configuration version", value: `${project.stage_configuration_version} → ${project.stage_configuration_version + 1}` },
    ],
    snapshot: {
      projectVersion: project.stage_configuration_version,
      directionId: current.id,
      neighborId: neighbor.id,
      move: request.move,
      request: z.json().parse(request),
      directionBefore: current.display_order,
      neighborBefore: neighbor.display_order,
      directionAfter: neighbor.display_order,
      neighborAfter: current.display_order,
    },
  };
}

async function prepareStatus(request: z.infer<typeof statusRequest>, actor: DomainActor) {
  const { client, project } = await readProject(request.projectId, actor);
  if (project.status === "completed") throw new Error("Completed projects are read-only");
  const directions = await directionsForProject(request.projectId);
  const direction = directions.find((item) => item.id === request.directionId);
  if (!direction) throw new Error("Project work direction unavailable");
  const allowed = direction.status === "planned" ? ["active"]
    : direction.status === "active" ? ["paused", "completed"]
      : direction.status === "paused" ? ["active", "planned", "completed"]
        : ["active"];
  if (!allowed.includes(request.status)) throw new Error("This work direction status transition is unavailable");

  const { data: stages, error: stageError } = await client.from("project_task_stage_columns")
    .select("stage,display_name,kind,deleted_at").eq("project_id", request.projectId).eq("direction_id", direction.id);
  if (stageError || !stages) throw new Error("Work direction stages unavailable");
  const stageKinds = new Map(stages.map((stage) => [stage.stage, { name: stage.display_name, kind: stage.kind, deletedAt: stage.deleted_at }]));
  const stageIds = stages.map((stage) => stage.stage);
  const { data: tasks, error: taskError } = stageIds.length
    ? await client.from("tasks").select("id,title,stage,status,due_date").eq("project_id", request.projectId).in("stage", stageIds)
    : { data: [], error: null };
  if (taskError || !tasks) throw new Error("Work direction tasks unavailable");
  const blockers = request.status === "completed"
    ? tasks.filter((task) => stageKinds.get(task.stage)?.kind === "work" && stageKinds.get(task.stage)?.deletedAt === null
      && task.status !== "completed" && task.status !== "cancelled")
    : request.status === "planned"
      ? tasks.filter((task) => stageKinds.get(task.stage)?.kind === "work" && task.status !== "todo" && task.status !== "cancelled")
      : [];
  if (blockers.length) throw new Error(request.status === "completed"
    ? "Complete or cancel all work tasks before completing this direction"
    : "Return all work tasks to todo or cancel them before planning this direction");

  const frozenTasks = request.status === "completed"
    ? tasks.filter((task) => stageKinds.get(task.stage)?.kind === "work" && stageKinds.get(task.stage)?.deletedAt === null)
    : [];
  return {
    summary: `Set ${direction.name ?? direction.kind ?? "work direction"} to ${request.status}`,
    fields: [
      { label: "Project", value: project.name },
      { label: "Direction", value: direction.name ?? direction.kind ?? direction.id },
      { label: "Status", value: `${direction.status} → ${request.status}` },
      ...(request.status === "completed" ? [
        { label: "Effect on work tasks", value: `${frozenTasks.length} tasks in this direction's work stages become read-only` },
        ...previewTextFields("Affected tasks", frozenTasks.length
          ? frozenTasks.map((task) => `${task.title} [${task.id}] · ${task.status}`).join("\n")
          : "No work tasks"),
      ] : []),
      { label: "Project configuration version", value: `${project.stage_configuration_version} → ${project.stage_configuration_version + 1}` },
    ],
    snapshot: {
      projectVersion: project.stage_configuration_version,
      directionId: direction.id,
      currentStatus: direction.status,
      nextStatus: request.status,
      request: z.json().parse(request),
      stages: stages.map((stage) => ({ stage: stage.stage, kind: stage.kind, displayName: stage.display_name, deletedAt: stage.deleted_at })),
      tasks: tasks.map((task) => ({ id: task.id, title: task.title, stage: task.stage, status: task.status, dueDate: task.due_date })),
    },
  };
}

function savedOutcome(data: unknown, error: { message: string } | null, request: { projectId: string }, directionId?: string) {
  const result = z.uuid().safeParse(data);
  return error || !result.success
    ? { status: "failed" as const }
    : { status: "completed" as const, result: { id: result.data, projectId: request.projectId, ...(directionId ? { directionId } : {}) } };
}

export const projectDirectionActions: DomainAction[] = [
  defineDomainAction({
    name: "create_project_work_direction",
    title: "Create a project work direction",
    adminOnly: true,
    requestSchema: createRequest,
    endpoint: "POST /rest/v1/rpc/create_mcp_project_work_direction",
    prepare: prepareCreate,
    async execute(request, actor, context) {
      if (!actor.isAdmin || !z.object({ projectVersion: z.number().int().nonnegative(), request: z.json() }).safeParse(context.snapshot).success) return { status: "failed" };
      const { data, error } = await (await createClient()).rpc("create_mcp_project_work_direction");
      return savedOutcome(data, error, request);
    },
  }),
  defineDomainAction({
    name: "update_project_work_direction",
    title: "Update a project work direction",
    adminOnly: true,
    requestSchema: updateRequest,
    endpoint: "POST /rest/v1/rpc/update_mcp_project_work_direction",
    prepare: prepareUpdate,
    async execute(request, actor, context) {
      if (!actor.isAdmin || !z.object({ projectVersion: z.number().int().nonnegative(), request: z.json(), directionId: id }).safeParse(context.snapshot).success) return { status: "failed" };
      const { data, error } = await (await createClient()).rpc("update_mcp_project_work_direction");
      return savedOutcome(data, error, request, request.directionId);
    },
  }),
  defineDomainAction({
    name: "reorder_project_work_direction",
    title: "Reorder project work directions",
    adminOnly: true,
    requestSchema: reorderRequest,
    endpoint: "POST /rest/v1/rpc/reorder_mcp_project_work_direction",
    prepare: prepareReorder,
    async execute(request, actor, context) {
      if (!actor.isAdmin || !z.object({ projectVersion: z.number().int().nonnegative(), directionId: id, neighborId: id, move: z.enum(["up", "down"]) }).safeParse(context.snapshot).success) return { status: "failed" };
      const { data, error } = await (await createClient()).rpc("reorder_mcp_project_work_direction");
      return savedOutcome(data, error, request, request.directionId);
    },
  }),
  defineDomainAction({
    name: "set_project_work_direction_status",
    title: "Change a project work direction status",
    adminOnly: true,
    requestSchema: statusRequest,
    endpoint: "POST /rest/v1/rpc/set_mcp_project_work_direction_status",
    prepare: prepareStatus,
    async execute(request, actor, context) {
      if (!actor.isAdmin || !z.object({ projectVersion: z.number().int().nonnegative(), directionId: id, currentStatus: directionStatusSchema, nextStatus: directionStatusSchema }).safeParse(context.snapshot).success) return { status: "failed" };
      const { data, error } = await (await createClient()).rpc("set_mcp_project_work_direction_status");
      return error ? { status: "failed" } : { status: "completed", result: { projectId: request.projectId, directionId: request.directionId, status: request.status } };
    },
  }),
];
