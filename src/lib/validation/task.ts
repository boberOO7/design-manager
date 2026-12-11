import { z } from "zod";
import { TASK_PRIORITY_VALUES } from "../../types/tasks";
import { taskStageSchema } from "@/lib/task-stages";
import { TASK_MILESTONE_STATUSES } from "@/lib/task-deadlines";
import { taskReviewerIdsSchema } from "./task-review";

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const dateSchema = z.string().refine((value) => {
  if (!datePattern.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "Enter a valid date");
const optionalDateSchema = z.preprocess(
  (value) => value === "" ? undefined : value,
  dateSchema.optional(),
);

const optionalCompletedAreaSchema = z.preprocess(
  (value) => value === "" || value === null ? undefined : value,
  z.coerce.number().finite("Enter a valid area").positive("Area must be greater than zero").max(1_000_000, "Area is too large").optional(),
);

const optionalAssigneeSchema = z.preprocess(
  (value) => value === "" || value === undefined ? null : value,
  z.uuid("Choose a valid project member").nullable(),
);
const collaboratorIdsSchema = z.array(z.uuid("Choose valid project members")).max(50).default([])
  .refine((ids) => new Set(ids).size === ids.length, "Choose each co-assignee only once");
const taskDeadlineSchema = z.object({ target_status: z.enum(TASK_MILESTONE_STATUSES), due_date: optionalDateSchema }).strict();
const taskDeadlinesSchema = z.array(taskDeadlineSchema).max(TASK_MILESTONE_STATUSES.length)
  .refine((deadlines) => deadlines.every((deadline) => deadline.due_date !== undefined), "Enter a valid deadline date")
  .refine((deadlines) => new Set(deadlines.map((deadline) => deadline.target_status)).size === deadlines.length, "Choose each workflow point only once");

const progressWeightSchema = z.coerce.number().finite("Enter a valid weight").positive("Weight must be greater than zero").max(1000, "Weight is too large");
const optionalProgressWeightSchema = z.preprocess(
  (value) => value === "" || value === null ? undefined : value,
  progressWeightSchema.optional(),
);
const checklistWeightSchema = z.coerce.number().finite("Enter a valid weight").int("Weight must be a whole number").positive("Weight must be greater than zero").max(1000, "Weight is too large");
const checklistTemplateItemsSchema = z.preprocess(
  (value) => {
    if (typeof value !== "string" || value === "") return [];
    try { return JSON.parse(value); } catch { return value; }
  },
  z.array(z.object({ title: z.string().trim().min(1).max(200), weight: checklistWeightSchema }).strict()).max(50),
);

export const taskCreationSchema = z.object({
  title: z.string().trim().min(1, "Task title is required").max(200, "Task title is too long"),
  description: z.preprocess(
    (value) => value === "" ? undefined : value,
    z.string().trim().max(5000, "Description is too long").optional(),
  ),
  assignee_id: optionalAssigneeSchema,
  collaborator_ids: collaboratorIdsSchema,
  priority: z.enum(TASK_PRIORITY_VALUES),
  stage: taskStageSchema,
  deadlines: taskDeadlinesSchema.default([]),
  completed_area_m2: optionalCompletedAreaSchema,
  include_in_productivity: z.boolean().default(true),
  progress_weight: optionalProgressWeightSchema,
  checklist_template_id: z.preprocess((value) => value === "" || value === undefined ? null : value, z.uuid("Choose a valid checklist template").nullable()),
  checklist_items: checklistTemplateItemsSchema,
}).strict();

export const taskStatusUpdateSchema = z.object({
  task_id: z.uuid("Choose a valid task"),
  status: z.enum(["todo", "in_progress", "internal_review", "review", "completed"]),
});

export const taskStatusPayloadSchema = z.object({
  status: z.enum(["todo", "in_progress", "internal_review", "review", "completed"]),
}).strict();

export const taskBulkStatusMovePayloadSchema = z.object({
  stage: taskStageSchema,
  source_statuses: z.array(z.enum(["todo", "in_progress", "internal_review", "review", "completed", "cancelled"])).min(1).max(6),
  target_status: z.enum(["todo", "in_progress", "internal_review", "review", "completed"]),
  task_ids: z.array(z.uuid("Choose valid tasks")).min(1).max(200),
}).strict().refine((value) => new Set(value.task_ids).size === value.task_ids.length, "Choose unique tasks");

export const taskBulkStageAssignmentPayloadSchema = z.object({
  stage: taskStageSchema,
  assignee_id: z.uuid("Choose a valid project member"),
  scope: z.enum(["unassigned", "all"]),
}).strict();

export const taskBulkAssignmentPayloadSchema = z.object({
  stage: taskStageSchema,
  assignee_id: z.uuid("Choose a valid project member"),
  task_ids: z.array(z.uuid("Choose valid tasks")).min(1).max(200),
}).strict().refine((value) => new Set(value.task_ids).size === value.task_ids.length, "Choose unique tasks");

export const taskBulkPriorityPayloadSchema = z.object({
  stage: taskStageSchema,
  priority: z.enum(TASK_PRIORITY_VALUES),
  task_ids: z.array(z.uuid("Choose valid tasks")).min(1).max(200),
}).strict().refine((value) => new Set(value.task_ids).size === value.task_ids.length, "Choose unique tasks");

export const taskBulkDeadlinePayloadSchema = z.object({
  stage: taskStageSchema,
  target_status: z.enum(TASK_MILESTONE_STATUSES),
  due_date: dateSchema,
  task_ids: z.array(z.uuid("Choose valid tasks")).min(1).max(200),
}).strict().refine((value) => new Set(value.task_ids).size === value.task_ids.length, "Choose unique tasks");

export const projectTemplateStageApplicationSchema = z.object({
  project_id: z.uuid("Choose a valid project"),
  template_id: z.uuid("Choose a valid project template"),
  source_stage: z.enum(["stage_1", "stage_2", "stage_3", "stage_4"]),
  destination_stage: taskStageSchema,
  anchor_date: optionalDateSchema,
}).strict();

export const taskEditSchema = z.object({
  title: z.string().trim().min(1, "Task title is required").max(200, "Task title is too long"),
  description: z.preprocess(
    (value) => value === "" ? undefined : value,
    z.string().trim().max(5000, "Description is too long").optional(),
  ),
  assignee_id: optionalAssigneeSchema,
  collaborator_ids: collaboratorIdsSchema,
  priority: z.enum(TASK_PRIORITY_VALUES),
  deadlines: taskDeadlinesSchema.default([]),
  completed_area_m2: optionalCompletedAreaSchema,
  include_in_productivity: z.boolean().optional(),
  progress_weight: progressWeightSchema,
  stage: taskStageSchema,
  completed_at: optionalDateSchema,
  reviewer_ids: taskReviewerIdsSchema.optional(),
  review_round_id: z.uuid().optional(),
  review_reviewer_id: z.uuid().optional(),
}).strict().refine(value => Boolean(value.review_round_id) === Boolean(value.review_reviewer_id), "Provide the current review round and reviewer together");

export const completedTaskAccountingEditSchema = z.object({
  completed_at: dateSchema.optional(),
  include_in_productivity: z.boolean().optional(),
}).strict().refine(value => value.completed_at !== undefined || value.include_in_productivity !== undefined);

export const taskProductionProgressSchema = z.object({
  production_completion: z.coerce.number().finite("Enter a valid percentage").min(0).max(100),
}).strict();

export const checklistItemCreateSchema = z.object({
  title: z.string().trim().min(1, "Checklist item title is required").max(200, "Checklist item title is too long"),
  weight: checklistWeightSchema.default(1),
}).strict();

export const taskChecklistTemplateSchema = z.object({
  checklist_template_id: z.uuid("Choose a valid checklist template").nullable(),
}).strict();

export const taskStructureSchema = z.object({
  title: taskEditSchema.shape.title,
  completed_area_m2: optionalCompletedAreaSchema.transform((value) => value ?? null),
  checklist_template_id: taskChecklistTemplateSchema.shape.checklist_template_id,
}).strict();

export const stageTaskEditSchema = z.object({
  stage: taskStageSchema,
  updates: z.array(taskStructureSchema.extend({ id: z.uuid(), previous: taskStructureSchema }).strict()),
  creates: z.array(taskStructureSchema.extend({ client_key: z.uuid(), source_task_id: z.uuid().nullable() }).strict()),
  delete_ids: z.array(z.uuid()),
  order: z.array(z.uuid()),
}).strict().refine(({ updates, delete_ids }) => {
  const ids = [...updates.map((task) => task.id), ...delete_ids];
  return new Set(ids).size === ids.length;
}, "Choose each task only once").refine(({ order, creates }) => {
  const keys = creates.map((task) => task.client_key);
  return new Set(keys).size === keys.length && new Set(order).size === order.length
    && keys.every((key) => order.includes(key));
}, "Choose every new task exactly once");

export const checklistItemUpdateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  weight: checklistWeightSchema.optional(),
  is_completed: z.boolean().optional(),
  is_not_needed: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "Provide a checklist change");

export type TaskEditInput = z.infer<typeof taskEditSchema>;
export type TaskEditField = keyof TaskEditInput;

export type TaskCreationInput = z.infer<typeof taskCreationSchema>;
export type TaskCreationField = keyof TaskCreationInput;

export type TaskActionState = {
  success?: boolean;
  formError?: string;
  fieldErrors?: Partial<Record<TaskCreationField, string>>;
};

export type TaskStatusActionState = {
  success?: boolean;
  projectStatus?: string;
  formError?: string;
};

function getFormString(formData: FormData, field: string): string | undefined {
  const value = formData.get(field);
  return typeof value === "string" ? value : undefined;
}

function getFormJson(formData: FormData, field: string): unknown {
  const value = getFormString(formData, field);
  if (!value) return undefined;
  try { return JSON.parse(value); } catch { return value; }
}

export function getTaskCreationInput(formData: FormData) {
  return {
    title: getFormString(formData, "title"),
    description: getFormString(formData, "description"),
    assignee_id: getFormString(formData, "assignee_id"),
    collaborator_ids: getFormJson(formData, "collaborator_ids"),
    priority: getFormString(formData, "priority"),
    stage: getFormString(formData, "stage"),
    deadlines: getFormJson(formData, "deadlines"),
    completed_area_m2: getFormString(formData, "completed_area_m2"),
    include_in_productivity: getFormJson(formData, "include_in_productivity"),
    checklist_template_id: getFormString(formData, "checklist_template_id"),
    checklist_items: getFormString(formData, "checklist_items"),
    progress_weight: getFormString(formData, "progress_weight"),
  };
}

export function getTaskStatusInput(formData: FormData) {
  return {
    task_id: getFormString(formData, "task_id"),
    status: getFormString(formData, "status"),
  };
}
