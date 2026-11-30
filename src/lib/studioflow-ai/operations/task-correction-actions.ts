import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { defineDomainAction } from "../domain-tools";

const manageTaskCorrectionInput = z.discriminatedUnion("action", [
  z.strictObject({ taskId: z.uuid(), correctionId: z.uuid(), action: z.literal("update"), description: z.string().trim().min(1).max(5000), assigneeId: z.uuid(), dueDate: z.iso.date().nullable(), reviewerIds: z.array(z.uuid()).min(1).max(10) }),
  z.strictObject({ taskId: z.uuid(), correctionId: z.uuid(), action: z.enum(["submit", "complete", "resume"]) }),
]);

const correctionSnapshotSchema = z.strictObject({
  taskStatus: z.literal("completed"),
  taskUpdatedAt: z.string(),
  taskStage: z.string(),
  projectStatus: z.string(),
  projectArchivedAt: z.string().nullable(),
  correctionStatus: z.enum(["in_progress", "internal_review", "review", "closed"]),
  correctionUpdatedAt: z.string(),
  description: z.string(),
  assigneeId: z.uuid(),
  dueDate: z.iso.date().nullable(),
  reviewerIds: z.array(z.uuid()),
  enabledStatuses: z.array(z.string()),
  latestReviewRound: z.number().int().nonnegative(),
});

function destination(action: "complete" | "resume") {
  return action === "complete" ? "completed" : "in_progress";
}

export const manageTaskCorrection = defineDomainAction({
  name: "manage_task_correction",
  title: "Manage a task correction",
  endpoint: "POST /rest/v1/rpc/ai_integration_manage_task_correction",
  requestSchema: manageTaskCorrectionInput,
  async prepare(input, actor) {
    const client = await createClient();
    const { data: task, error: taskError } = await client.from("tasks")
      .select("id,title,status,updated_at,stage,project_id,project:projects!tasks_project_id_fkey!inner(studio_id,name,status,archived_at)")
      .eq("id", input.taskId).eq("project.studio_id", actor.studioId).maybeSingle();
    const project = task?.project && (Array.isArray(task.project) ? task.project[0] : task.project);
    if (taskError || !task || !project || task.status !== "completed" || project.archived_at || project.status === "archived") {
      throw new Error("This correction is unavailable because its completed task or project is no longer active.");
    }

    const { data: correction, error: correctionError } = await client.from("task_corrections")
      .select("id,description,assignee_id,due_date,status,reviewer_ids,updated_at")
      .eq("id", input.correctionId).eq("task_id", task.id).maybeSingle();
    if (correctionError || !correction || correction.status === "closed") throw new Error("This task correction is unavailable or already closed.");
    if (!actor.isAdmin && correction.assignee_id !== actor.userId) {
      throw new Error("Only the correction assignee or a studio administrator can manage this correction.");
    }

    const [stageResult, roundResult] = await Promise.all([
      client.from("project_task_stage_columns").select("enabled_statuses")
        .eq("project_id", task.project_id).eq("stage", task.stage).maybeSingle(),
      client.from("task_review_rounds").select("round_number")
        .eq("task_id", task.id).eq("correction_id", correction.id).order("round_number", { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (stageResult.error || !stageResult.data || roundResult.error) throw new Error("Correction workflow settings are unavailable.");

    if (input.action === "update" || input.action === "submit") {
      if (correction.status !== "in_progress") throw new Error("Only an in-progress correction can be updated or submitted.");
    } else if (correction.status !== "review") {
      throw new Error("Resolve the client review before completing or resuming this correction.");
    }
    if ((input.action === "complete" || input.action === "resume") && !stageResult.data.enabled_statuses.includes(destination(input.action))) {
      throw new Error(`The ${destination(input.action)} status is not enabled for this task stage.`);
    }
    if (input.action === "update") {
      if (!actor.isAdmin && input.assigneeId !== actor.userId) throw new Error("You can only assign your own task correction.");
      if (!actor.isAdmin && input.reviewerIds.join(",") !== correction.reviewer_ids.join(",")) {
        throw new Error("Only studio administrators can change the correction reviewer sequence.");
      }
      if (new Set(input.reviewerIds).size !== input.reviewerIds.length) throw new Error("Choose unique correction reviewers.");
    }

    const peopleIds = [...new Set([
      correction.assignee_id,
      ...correction.reviewer_ids,
      ...(input.action === "update" ? [input.assigneeId, ...input.reviewerIds] : []),
    ])];
    const { data: people, error: peopleError } = await client.from("profiles").select("id,full_name").in("id", peopleIds).eq("is_active", true);
    if (peopleError || !people) throw new Error("Correction assignment details are unavailable.");
    const names = new Map(people.map(({ id, full_name }) => [id, full_name]));
    const nextAssigneeId = input.action === "update" ? input.assigneeId : correction.assignee_id;
    const nextReviewers = input.action === "update" ? input.reviewerIds : correction.reviewer_ids;
    const nextDescription = input.action === "update" ? input.description : correction.description;
    const nextDueDate = input.action === "update" ? input.dueDate : correction.due_date;
    const actionTitle = { update: "Update", submit: "Submit", complete: "Complete", resume: "Resume" }[input.action];
    const actionEffect = {
      update: "Save the correction details while keeping the original task completed.",
      submit: "Start a new internal review round with the configured reviewers.",
      complete: "Close this correction while preserving the original task completion and review history.",
      resume: "Reopen this correction for more work while preserving the original task completion and review history.",
    }[input.action];
    const resultingStatus = {
      update: "in_progress",
      submit: "internal_review",
      complete: "closed",
      resume: "in_progress",
    }[input.action];
    const snapshot = correctionSnapshotSchema.parse({
      taskStatus: task.status,
      taskUpdatedAt: task.updated_at,
      taskStage: task.stage,
      projectStatus: project.status,
      projectArchivedAt: project.archived_at,
      correctionStatus: correction.status,
      correctionUpdatedAt: correction.updated_at,
      description: correction.description,
      assigneeId: correction.assignee_id,
      dueDate: correction.due_date,
      reviewerIds: correction.reviewer_ids,
      enabledStatuses: stageResult.data.enabled_statuses,
      latestReviewRound: roundResult.data?.round_number ?? 0,
    });
    return {
      summary: `${actionTitle} correction for “${task.title}”`,
      fields: [
        { label: "Project", value: project.name },
        { label: "Correction", value: nextDescription },
        { label: "Assignee", value: names.get(nextAssigneeId) ?? "Unavailable" },
        { label: "Due date", value: nextDueDate ?? "No due date" },
        { label: "Reviewers", value: nextReviewers.map((id) => names.get(id) ?? "Unavailable").join(", ") },
        { label: "Current status", value: correction.status },
        { label: "New status", value: resultingStatus },
        { label: "Effect", value: actionEffect },
      ],
      snapshot,
    };
  },
  async execute(input, _actor, context) {
    correctionSnapshotSchema.parse(context.snapshot);
    const { error } = await (await createClient()).rpc("ai_integration_manage_task_correction", {
      p_task_id: input.taskId,
      p_correction_id: input.correctionId,
      p_action: input.action,
    });
    if (error) return { status: "failed" };
    return { status: "completed", result: { taskId: input.taskId, correctionId: input.correctionId, action: input.action } };
  },
});

export const taskCorrectionActions = [manageTaskCorrection];

export const taskCorrectionActionSchemas = { manageTaskCorrectionInput, correctionSnapshotSchema };
