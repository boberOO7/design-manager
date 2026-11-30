import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { checklistItemUpdateSchema } from "@/lib/validation/task";
import { defineDomainAction } from "../domain-tools";

const editChecklistInput = z.strictObject({
  taskId: z.uuid(),
  itemId: z.uuid(),
  changes: checklistItemUpdateSchema,
});
const assignChecklistTemplateInput = z.strictObject({ taskId: z.uuid(), checklistTemplateId: z.uuid() });
const taskSnapshotSchema = z.strictObject({ updatedAt: z.string(), status: z.string() });
const checklistSnapshotSchema = z.strictObject({ updatedAt: z.string(), taskUpdatedAt: z.string(), taskStatus: z.string() });

async function readEditableTask(taskId: string, studioId: string) {
  const client = await createClient();
  const { data, error } = await client.from("tasks")
    .select("id,project_id,title,status,checklist_template_id,updated_at,project:projects!inner(studio_id)")
    .eq("id", taskId).eq("project.studio_id", studioId).maybeSingle();
  const project = data?.project && (Array.isArray(data.project) ? data.project[0] : data.project);
  if (error || !data || !project || !["todo", "in_progress"].includes(data.status)) {
    throw new Error("Checklist editing is available only for editable tasks in this studio.");
  }
  return { client, task: data };
}

function itemChanges(input: z.infer<typeof editChecklistInput>["changes"]) {
  const update: { title?: string; weight?: number; is_completed?: boolean; is_not_needed?: boolean } = {};
  if (input.title !== undefined) update.title = input.title;
  if (input.weight !== undefined) update.weight = input.weight;
  if (input.is_completed !== undefined) {
    update.is_completed = input.is_completed;
    update.is_not_needed = false;
  }
  if (input.is_not_needed !== undefined) {
    update.is_not_needed = input.is_not_needed;
    update.is_completed = false;
  }
  return update;
}

export const taskWorkflowActions = [
  defineDomainAction({
    name: "update_task_checklist_item",
    title: "Update a task checklist item",
    requestSchema: editChecklistInput,
    endpoint: "PATCH /rest/v1/task_checklist_items",
    async prepare(input, actor) {
      const { client, task } = await readEditableTask(input.taskId, actor.studioId);
      const { data: item, error } = await client.from("task_checklist_items")
        .select("id,title,weight,is_completed,is_not_needed,updated_at")
        .eq("id", input.itemId).eq("task_id", task.id).maybeSingle();
      if (error || !item) throw new Error("This checklist item is unavailable.");
      const changes = itemChanges(input.changes);
      return {
        summary: `Update checklist item “${changes.title ?? item.title}” for “${task.title}”`,
        fields: [
          { label: "Task", value: task.title },
          { label: "Checklist item", value: item.title },
          ...Object.entries(changes).map(([key, value]) => ({ label: key.replaceAll("_", " "), value: String(value) })),
        ],
        snapshot: { updatedAt: item.updated_at, taskUpdatedAt: task.updated_at, taskStatus: task.status },
      };
    },
    async execute(input, actor, context) {
      const snapshot = checklistSnapshotSchema.parse(context.snapshot);
      const client = await createClient();
      const { data, error } = await client.from("task_checklist_items").update(itemChanges(input.changes))
        .eq("id", input.itemId).eq("task_id", input.taskId).eq("updated_at", snapshot.updatedAt)
        .select("id").maybeSingle();
      if (error || !data) return { status: "failed" };
      return { status: "completed", result: { taskId: input.taskId, itemId: data.id, updated: true } };
    },
  }),
  defineDomainAction({
    name: "assign_task_checklist_template",
    title: "Assign a checklist template to a task",
    requestSchema: assignChecklistTemplateInput,
    endpoint: "POST /rest/v1/rpc/ai_integration_set_task_checklist_template",
    async prepare(input, actor) {
      const { client, task } = await readEditableTask(input.taskId, actor.studioId);
      const [templateResult, itemResult] = await Promise.all([
        client.from("checklist_templates").select("id,name,updated_at")
          .eq("id", input.checklistTemplateId).eq("studio_id", actor.studioId).is("archived_at", null).maybeSingle(),
        client.from("task_checklist_items").select("id", { count: "exact", head: true }).eq("task_id", task.id),
      ]);
      if (templateResult.error || !templateResult.data || itemResult.error || itemResult.count !== 0) {
        throw new Error("Choose an active checklist template for a task with no checklist items.");
      }
      if (task.checklist_template_id === templateResult.data.id) throw new Error("This checklist template is already assigned.");
      return {
        summary: `Assign checklist template “${templateResult.data.name}” to “${task.title}”`,
        fields: [
          { label: "Task", value: task.title },
          { label: "Template", value: templateResult.data.name },
          { label: "Effect", value: "Create pending checklist items from this template." },
        ],
        snapshot: { updatedAt: task.updated_at, status: task.status },
      };
    },
    async execute(input, _actor, context) {
      const snapshot = taskSnapshotSchema.parse(context.snapshot);
      const client = await createClient();
      const { error } = await client.rpc("ai_integration_set_task_checklist_template", {
        p_task_id: input.taskId,
        p_template_id: input.checklistTemplateId,
        p_expected_updated_at: snapshot.updatedAt,
        p_expected_status: snapshot.status,
      });
      return error ? { status: "failed" } : { status: "completed", result: { taskId: input.taskId, checklistTemplateId: input.checklistTemplateId, assigned: true } };
    },
  }),
];

export const taskWorkflowActionSchemas = { editChecklistInput, assignChecklistTemplateInput };
