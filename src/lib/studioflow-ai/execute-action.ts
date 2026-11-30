import "server-only";

import { createProjectTask } from "@/app/(app)/projects/[projectId]/task-actions";
import { POST as createCalendarEvent } from "@/app/api/calendar/events/route";
import { POST as addTaskComment } from "@/app/api/tasks/[taskId]/comments/route";
import { updateTaskStatusMutation } from "@/data/mutations/task-status";
import { calendarEventPayload, type StudioFlowAction } from "./action-inputs";
import { isMcpCoverageV3Enabled } from "./config";

type ExecutionStatus = "completed" | "failed" | "uncertain";

export async function executeApprovedAction(action: StudioFlowAction, origin: string): Promise<ExecutionStatus> {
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
      return result.success ? "completed" : result.fieldErrors ? "failed" : "uncertain";
    }
    case "update_task_status": {
      const input = action.request;
      const result = await updateTaskStatusMutation({ task_id: input.taskId, status: input.status }, {
        expectedUpdatedAt: action.updatedAt,
        expectedStatus: action.currentStatus,
        reportCommittedOnRefreshFailure: true,
      });
      return result.success ? "completed" : result.conflict ? "failed" : "uncertain";
    }
    case "add_task_comment": {
      const input = action.request;
      const response = await addTaskComment(jsonRequest(origin, `/api/tasks/${input.taskId}/comments`, { body: input.body }), {
        params: Promise.resolve({ taskId: input.taskId }),
      });
      return response.ok ? "completed" : response.status >= 500 ? "uncertain" : "failed";
    }
    case "create_calendar_event": {
      if (action.request.recurrenceRule && !isMcpCoverageV3Enabled()) return "failed";
      const response = await createCalendarEvent(jsonRequest(origin, "/api/calendar/events", calendarEventPayload(action.request)));
      return response.ok ? "completed" : response.status >= 500 ? "uncertain" : "failed";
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
