import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { deriveTaskReviewTransition, taskReviewDecisionActions } from "./task-review-decision";

const taskId = "10000000-0000-4000-8000-000000000001";
const roundId = "10000000-0000-4000-8000-000000000002";
const reviewerA = "10000000-0000-4000-8000-000000000003";
const reviewerB = "10000000-0000-4000-8000-000000000004";

describe("StudioFlow task review decisions", () => {
  it("exposes only approval and request-rework decisions through the guarded RPC", () => {
    const [action] = taskReviewDecisionActions;
    expect(action).toMatchObject({
      name: "resolve_task_review",
      endpoint: "POST /rest/v1/rpc/ai_integration_resolve_task_review",
    });
    expect(action.normalize({ taskId, roundId, action: "approved" })).toEqual({ taskId, roundId, action: "approved" });
    expect(action.normalize({ taskId, roundId, action: "rework", comment: "Revise the plan" })).toEqual({
      taskId, roundId, action: "rework", comment: "Revise the plan",
    });
    expect(() => action.normalize({ taskId, roundId, action: "approved", comment: "ignored" })).toThrow();
    expect(() => action.normalize({ taskId, roundId, action: "rework", comment: " " })).toThrow();
    expect(() => action.normalize({ taskId, roundId, action: "transfer", reviewerId: reviewerB })).toThrow();
  });

  it("previews the next reviewer and keeps an in-progress round active after a partial approval", () => {
    expect(deriveTaskReviewTransition({
      action: "approved", correctionId: null, reviewerIds: [reviewerA, reviewerB],
      approvedReviewerIds: [reviewerA], enabledStatuses: ["internal_review", "review", "completed"],
    })).toEqual({ taskStatus: "internal_review", correctionStatus: null, nextReviewerId: reviewerB });
  });

  it("uses canonical final-status precedence while keeping correction tasks completed", () => {
    expect(deriveTaskReviewTransition({
      action: "approved", correctionId: roundId, reviewerIds: [reviewerA],
      approvedReviewerIds: [reviewerA], enabledStatuses: ["review", "completed"],
    })).toEqual({ taskStatus: "completed", correctionStatus: "review", nextReviewerId: null });
    expect(deriveTaskReviewTransition({
      action: "approved", correctionId: roundId, reviewerIds: [reviewerA],
      approvedReviewerIds: [reviewerA], enabledStatuses: ["completed"],
    })).toEqual({ taskStatus: "completed", correctionStatus: "closed", nextReviewerId: null });
  });

  it("keeps the original task completed when correction review advances or requests rework", () => {
    expect(deriveTaskReviewTransition({
      action: "approved", correctionId: roundId, reviewerIds: [reviewerA, reviewerB],
      approvedReviewerIds: [reviewerA], enabledStatuses: ["in_progress", "internal_review", "review", "completed"],
    })).toEqual({ taskStatus: "completed", correctionStatus: "internal_review", nextReviewerId: reviewerB });
    expect(deriveTaskReviewTransition({
      action: "rework", correctionId: roundId, reviewerIds: [reviewerA, reviewerB],
      approvedReviewerIds: [reviewerA], enabledStatuses: ["in_progress", "internal_review"],
    })).toEqual({ taskStatus: "completed", correctionStatus: "in_progress", nextReviewerId: null });
    expect(deriveTaskReviewTransition({
      action: "rework", correctionId: null, reviewerIds: [reviewerA],
      approvedReviewerIds: [], enabledStatuses: ["in_progress", "internal_review"],
    })).toEqual({ taskStatus: "in_progress", correctionStatus: null, nextReviewerId: null });
  });
});
