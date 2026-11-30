import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { defineDomainAction } from "../domain-tools";

const resolveTaskReviewInput = z.discriminatedUnion("action", [
  z.strictObject({ taskId: z.uuid(), roundId: z.uuid(), action: z.literal("approved") }),
  z.strictObject({ taskId: z.uuid(), roundId: z.uuid(), action: z.literal("rework"), comment: z.string().trim().min(1).max(5000) }),
]);

const reviewSnapshotSchema = z.strictObject({
  taskStatus: z.enum(["internal_review", "completed"]),
  taskUpdatedAt: z.string(),
  taskStage: z.string(),
  projectStatus: z.string(),
  projectArchivedAt: z.string().nullable(),
  stageKind: z.string(),
  stageDeletedAt: z.string().nullable(),
  enabledStatuses: z.array(z.string()),
  correctionId: z.uuid().nullable(),
  correctionStatus: z.string().nullable(),
  correctionUpdatedAt: z.string().nullable(),
  roundReviewerId: z.uuid(),
  roundNumber: z.number().int().positive(),
  roundSubmittedAt: z.string(),
  comment: z.string().nullable(),
  reviewerIds: z.array(z.uuid()),
  approvedReviewerIds: z.array(z.uuid()),
  pendingReviewerIds: z.array(z.uuid()),
  timerClear: z.literal(true),
  nextTaskStatus: z.string(),
  nextCorrectionStatus: z.string().nullable(),
});

type ReviewTransitionInput = {
  action: "approved" | "rework";
  correctionId: string | null;
  reviewerIds: string[];
  approvedReviewerIds: string[];
  enabledStatuses: string[];
};

export function deriveTaskReviewTransition(input: ReviewTransitionInput) {
  const correctionRound = input.correctionId !== null;
  if (input.action === "rework") {
    return {
      taskStatus: correctionRound ? "completed" : "in_progress",
      correctionStatus: correctionRound ? "in_progress" : null,
      nextReviewerId: null,
    };
  }
  const pendingReviewerIds = input.reviewerIds.filter((id) => !input.approvedReviewerIds.includes(id));
  const nextReviewerId = pendingReviewerIds[0] ?? null;
  if (nextReviewerId) {
    return {
      taskStatus: correctionRound ? "completed" : "internal_review",
      correctionStatus: correctionRound ? "internal_review" : null,
      nextReviewerId,
    };
  }
  const taskStatus = input.enabledStatuses.includes("review")
    ? "review"
    : input.enabledStatuses.includes("completed")
      ? "completed"
      : null;
  if (!taskStatus) throw new Error("Enable a workflow status after Internal review.");
  return {
    taskStatus: correctionRound ? "completed" : taskStatus,
    correctionStatus: correctionRound ? (taskStatus === "completed" ? "closed" : "review") : null,
    nextReviewerId: null,
  };
}

export const resolveTaskReviewDecision = defineDomainAction({
  name: "resolve_task_review",
  title: "Approve or request changes in a task review",
  endpoint: "POST /rest/v1/rpc/ai_integration_resolve_task_review",
  requestSchema: resolveTaskReviewInput,
  async prepare(input, actor) {
    const client = await createClient();
    const { data: task, error: taskError } = await client.from("tasks")
      .select("id,title,status,updated_at,stage,project_id,assignee_id,project:projects!tasks_project_id_fkey!inner(studio_id,name,status,archived_at)")
      .eq("id", input.taskId).eq("project.studio_id", actor.studioId).maybeSingle();
    const project = task?.project && (Array.isArray(task.project) ? task.project[0] : task.project);
    if (taskError || !task || !project || (task.status !== "internal_review" && task.status !== "completed")
      || project.archived_at || project.status === "archived") {
      throw new Error("This task review is unavailable or no longer active.");
    }

    const { data: round, error: roundError } = await client.from("task_review_rounds")
      .select("id,round_number,reviewer_id,submitted_at,completed_at,result,correction_id")
      .eq("id", input.roundId).eq("task_id", task.id).maybeSingle();
    if (roundError || !round || round.completed_at || round.result) throw new Error("This review round is unavailable or already resolved.");

    const [stageResult, stepsResult, correctionResult] = await Promise.all([
      client.from("project_task_stage_columns").select("kind,deleted_at,enabled_statuses")
        .eq("project_id", task.project_id).eq("stage", task.stage).maybeSingle(),
      client.from("task_review_round_reviewers").select("reviewer_id,position,approved_at")
        .eq("round_id", round.id).order("position"),
      round.correction_id
        ? client.from("task_corrections").select("id,status,updated_at")
          .eq("id", round.correction_id).eq("task_id", task.id).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);
    if (stageResult.error || !stageResult.data || stepsResult.error || !stepsResult.data
      || correctionResult.error || (round.correction_id && !correctionResult.data)) {
      throw new Error("Review details are unavailable.");
    }
    if (project.status === "completed" && stageResult.data.kind === "work" && stageResult.data.deleted_at === null && !round.correction_id) {
      throw new Error("This project task is read-only.");
    }
    if ((!round.correction_id && task.status !== "internal_review")
      || (round.correction_id && (task.status !== "completed" || correctionResult.data?.status !== "internal_review"))) {
      throw new Error("This review round is unavailable or no longer active.");
    }

    const reviewerIds = stepsResult.data.map(({ reviewer_id }) => reviewer_id);
    const approvedReviewerIds = stepsResult.data.filter(({ approved_at }) => approved_at !== null).map(({ reviewer_id }) => reviewer_id);
    const pendingReviewerIds = reviewerIds.filter((id) => !approvedReviewerIds.includes(id));
    if (!reviewerIds.length || pendingReviewerIds[0] !== round.reviewer_id) {
      throw new Error("This review round has no active reviewer step.");
    }
    if (!actor.isAdmin && actor.userId !== round.reviewer_id) {
      throw new Error("Only the current reviewer or a studio administrator can resolve this review.");
    }

    // update_task_review checkpoints and pauses the current reviewer's timer when the round advances.
    // Restrict approval to timer-free rounds so the approved effects stay exact and visible.
    const { data: activeSessions, error: timerError } = await client.from("review_timer_sessions")
      .select("id").eq("studio_id", actor.studioId).eq("user_id", round.reviewer_id).eq("state", "active");
    if (timerError || !activeSessions) throw new Error("Review timer state is unavailable.");
    if (activeSessions.length) {
      const { data: memberships, error: membershipError } = await client.from("review_timer_members")
        .select("session_id").eq("round_id", round.id).is("finished_at", null)
        .in("session_id", activeSessions.map(({ id }) => id));
      if (membershipError || !memberships) throw new Error("Review timer state is unavailable.");
      if (memberships.length) throw new Error("Resolve this review in StudioFlow while its timer is active.");
    }

    const transition = deriveTaskReviewTransition({
      action: input.action,
      correctionId: round.correction_id,
      reviewerIds,
      approvedReviewerIds: input.action === "approved" ? [...approvedReviewerIds, round.reviewer_id] : approvedReviewerIds,
      enabledStatuses: stageResult.data.enabled_statuses,
    });
    const peopleIds = [...new Set([...(task.assignee_id ? [task.assignee_id] : []), ...reviewerIds])];
    const { data: people, error: peopleError } = await client.from("profiles")
      .select("id,full_name").in("id", peopleIds).eq("is_active", true);
    if (peopleError || !people) throw new Error("Review participants are unavailable.");
    const names = new Map(people.map(({ id, full_name }) => [id, full_name]));
    const correction = correctionResult.data;
    const snapshot = reviewSnapshotSchema.parse({
      taskStatus: task.status,
      taskUpdatedAt: task.updated_at,
      taskStage: task.stage,
      projectStatus: project.status,
      projectArchivedAt: project.archived_at,
      stageKind: stageResult.data.kind,
      stageDeletedAt: stageResult.data.deleted_at,
      enabledStatuses: stageResult.data.enabled_statuses,
      correctionId: round.correction_id,
      correctionStatus: correction?.status ?? null,
      correctionUpdatedAt: correction?.updated_at ?? null,
      roundReviewerId: round.reviewer_id,
      roundNumber: round.round_number,
      roundSubmittedAt: round.submitted_at,
      comment: input.action === "rework" ? input.comment : null,
      reviewerIds,
      approvedReviewerIds,
      pendingReviewerIds,
      timerClear: true,
      nextTaskStatus: transition.taskStatus,
      nextCorrectionStatus: transition.correctionStatus,
    });
    const isFinal = input.action === "approved" && transition.nextReviewerId === null;
    return {
      summary: `${input.action === "approved" ? "Approve" : "Request changes for"} review round ${round.round_number} on “${task.title}”`,
      fields: [
        { label: "Project", value: project.name },
        { label: "Current reviewer", value: names.get(round.reviewer_id) ?? "Unavailable" },
        { label: "Reviewer sequence", value: reviewerIds.map((id) => `${approvedReviewerIds.includes(id) || (id === round.reviewer_id && input.action === "approved") ? "✓ " : ""}${names.get(id) ?? "Unavailable"}`).join(" → ") },
        ...(input.action === "rework" ? [{ label: "Requested changes", value: input.comment }] : []),
        { label: "Result", value: input.action === "approved" ? (isFinal ? "Review round approved" : "Current reviewer approved") : "Review returned for changes" },
        { label: "Task status after action", value: transition.taskStatus },
        ...(round.correction_id ? [{ label: "Correction status after action", value: transition.correctionStatus ?? "Unavailable" }] : []),
        ...(transition.nextReviewerId ? [{ label: "Next reviewer", value: names.get(transition.nextReviewerId) ?? "Unavailable" }] : []),
        { label: "Review history", value: isFinal || input.action === "rework" ? "Record this decision and complete the active review round." : "Record this reviewer decision and keep the round active." },
        { label: "Timer effect", value: "No active timer will be checkpointed by this action." },
      ],
      snapshot,
    };
  },
  async execute(input, _actor, context) {
    const snapshot = reviewSnapshotSchema.parse(context.snapshot);
    const { error } = await (await createClient()).rpc("ai_integration_resolve_task_review", {
      p_task_id: input.taskId,
      p_round_id: input.roundId,
      p_action: input.action,
      p_expected_reviewer_id: snapshot.roundReviewerId,
      ...(input.action === "rework" ? { p_comment: input.comment } : {}),
    });
    if (error) return { status: "failed" };
    return { status: "completed", result: { taskId: input.taskId, roundId: input.roundId, action: input.action } };
  },
});

export const taskReviewDecisionActions = [resolveTaskReviewDecision];
export const taskReviewDecisionSchemas = { resolveTaskReviewInput, reviewSnapshotSchema };
