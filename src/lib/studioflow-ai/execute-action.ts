import "server-only";

import { z } from "zod";

import { createProjectTask } from "@/app/(app)/projects/[projectId]/task-actions";
import { POST as createCalendarEvent } from "@/app/api/calendar/events/route";
import { POST as addTaskComment } from "@/app/api/tasks/[taskId]/comments/route";
import { updateTaskStatusMutation } from "@/data/mutations/task-status";
import { calendarEventPayload, type StudioFlowAction } from "./action-inputs";
import { isMcpCoverageV3Enabled } from "./config";
import type { DomainExecutionOutcome } from "./domain-tools";

export async function executeBaselineAction(action: StudioFlowAction, origin: string): Promise<DomainExecutionOutcome> {
  switch (action.operation) {
    case "create_task": {
      const input = action.request;
      const form = new FormData();
      form.set("title", input.title);
      form.set("stage", input.stage);
      form.set("priority", input.priority);
      form.set("deadlines", JSON.stringify(input.deadlines.map(({ targetStatus, dueDate }) => ({
        target_status: targetStatus,
        due_date: dueDate,
      }))));
      form.set("checklist_items", JSON.stringify(input.checklist));
      if (input.description) form.set("description", input.description);
      if (input.assigneeId) form.set("assignee_id", input.assigneeId);
      const result = await createProjectTask(input.projectId, {}, form);
      return result.success && result.taskId ? {
        status: "completed", result: { taskId: result.taskId, projectId: input.projectId },
      } : { status: result.fieldErrors ? "failed" : "uncertain" };
    }
    case "update_task_status": {
      const input = action.request;
      const result = await updateTaskStatusMutation({ task_id: input.taskId, status: input.status }, {
        expectedUpdatedAt: action.updatedAt,
        expectedStatus: action.currentStatus,
        reportCommittedOnRefreshFailure: true,
      });
      return result.success ? {
        status: "completed", result: { taskId: input.taskId, projectId: action.projectId, status: input.status },
      } : { status: result.conflict ? "failed" : "uncertain" };
    }
    case "add_task_comment": {
      const input = action.request;
      const response = await addTaskComment(jsonRequest(origin, `/api/tasks/${input.taskId}/comments`, { body: input.body }), {
        params: Promise.resolve({ taskId: input.taskId }),
      });
      if (!response.ok) return { status: response.status >= 500 ? "uncertain" : "failed" };
      const created = z.object({ comment: z.object({ id: z.uuid() }) }).parse(await response.json());
      return { status: "completed", result: { taskId: input.taskId, commentId: created.comment.id } };
    }
    case "create_calendar_event": {
      if (action.request.recurrenceRule && !isMcpCoverageV3Enabled()) return { status: "failed" };
      const response = await createCalendarEvent(jsonRequest(origin, "/api/calendar/events", calendarEventPayload(action.request)));
      if (!response.ok) return { status: response.status >= 500 ? "uncertain" : "failed" };
      const created = z.object({ item: z.object({ id: z.uuid() }) }).parse(await response.json());
      return { status: "completed", result: { eventId: created.item.id } };
    }
  }
}

function jsonRequest(origin: string, path: string, data: object) {
  return new Request(new URL(path, origin), {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify(data),
  });
}
