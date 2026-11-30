import "server-only";

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { ActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { TASK_STATUS_VALUES } from "@/types/tasks";
import {
  addTaskCommentActionInput, createCalendarEventActionInput, createTaskActionInput,
  updateStatusActionInput, type StudioFlowAction,
} from "./action-inputs";
import { isMcpCoverageV3Enabled, type AiIntegrationConfig } from "./config";
import { consumeOAuthRate, type McpActor } from "./oauth/store";
import type { DomainJson } from "./domain-tools";

export const preparedOutput = z.object({ id: z.uuid(), status: z.string(), approvalUrl: z.url(), expiresAt: z.string() });
export const operationInstructions = "StudioFlow opens an approval page for this exact request. Reuse the same idempotency key when retrying the same action.";

export async function resolveActionIntent(
  config: AiIntegrationConfig,
  actor: McpActor,
  idempotencyKey: string,
  operation: string,
  request: DomainJson,
  action: Record<string, DomainJson> | null = null,
) {
  const { data, error } = await createAdminClient().rpc("ai_integration_prepare_action", {
    p_grant_id: actor.grantId,
    p_user_id: actor.userId,
    p_studio_id: actor.studioId,
    p_issuer: config.origin,
    p_resource: config.resource,
    p_idempotency_key: idempotencyKey,
    p_operation: operation,
    p_request: request,
    p_payload: action,
  });
  if (error?.code === "23505") {
    return { isError: true, content: [{ type: "text" as const, text: "That idempotency key already belongs to a different request." }] };
  }
  const intent = data?.[0];
  if (error) throw new Error("Action request unavailable");
  if (!intent) return null;
  const output = {
    id: intent.id,
    status: intent.status,
    approvalUrl: new URL(`/settings/ai-integrations/actions/${intent.id}`, config.origin).href,
    expiresAt: intent.expires_at,
  };
  return { structuredContent: output, content: [{ type: "text" as const, text: JSON.stringify(output) }] };
}

async function visibleProject(projectId: string, studioId: string) {
  const { data, error } = await (await createClient()).from("projects").select("id,name")
    .eq("id", projectId).eq("studio_id", studioId).is("archived_at", null).neq("status", "archived")
    .maybeSingle();
  if (error || !data) throw new Error("Project unavailable");
  return data;
}

async function visibleTask(taskId: string, studioId: string) {
  const { data, error } = await (await createClient()).from("tasks")
    .select("id,title,status,updated_at,project_id,assignee_id,project:projects!tasks_project_id_fkey!inner(studio_id,name)")
    .eq("id", taskId).eq("project.studio_id", studioId).maybeSingle();
  if (error || !data) throw new Error("Task unavailable");
  return data;
}

export function registerStudioFlowActions(
  server: McpServer,
  config: AiIntegrationConfig,
  actor: McpActor,
  membership: ActiveStudioMembership,
) {
  if (process.env.STUDIOFLOW_AI_ACTIONS_ENABLED !== "true" || !actor.writeAllowed) return;
  const isAdmin = membership.system_role === "admin";

  function register<Input extends { idempotencyKey: string }>(
    operation: StudioFlowAction["operation"],
    title: string,
    inputSchema: z.ZodType<Input>,
    prepare: (request: Omit<Input, "idempotencyKey">) => Promise<StudioFlowAction>,
  ) {
    server.registerTool(operation, {
      title,
      description: `${title}. ${operationInstructions}`,
      inputSchema,
      outputSchema: preparedOutput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, async ({ idempotencyKey, ...request }) => {
      try {
        // Keep worst-case payload creation below the 500/minute pruning batch.
        if (!await consumeOAuthRate("mcp:action-intents", 300)) {
          return { isError: true, content: [{ type: "text", text: "Action requests are temporarily limited. Try again shortly." }] };
        }
        const existing = await resolveActionIntent(config, actor, idempotencyKey, operation, z.json().parse(request));
        if (existing) return existing;
        const action = await prepare(request);
        const prepared = await resolveActionIntent(config, actor, idempotencyKey, operation, action.request, action);
        if (!prepared) throw new Error("Action request unavailable");
        return prepared;
      } catch {
        return { isError: true, content: [{ type: "text", text: "StudioFlow could not prepare this action with your current access." }] };
      }
    });
  }

  if (isAdmin) {
    register("create_task", "Request a new project task", createTaskActionInput, async (request) => {
      const project = await visibleProject(request.projectId, actor.studioId);
      return { operation: "create_task", request, projectName: project.name };
    });
    register("create_calendar_event", "Request a calendar event", createCalendarEventActionInput, async (request) => {
      if (request.recurrenceRule && !isMcpCoverageV3Enabled()) {
        throw new Error("Recurring calendar events require StudioFlow MCP Coverage V3.");
      }
      const project = request.projectId ? await visibleProject(request.projectId, actor.studioId) : null;
      return { operation: "create_calendar_event", request, ...(project ? { projectName: project.name } : {}) };
    });
  }
  register("update_task_status", "Request a task status change", updateStatusActionInput, async (request) => {
    const task = await visibleTask(request.taskId, actor.studioId);
    if (!isAdmin && task.assignee_id !== actor.userId) throw new Error("Task is not assigned to you");
    if (!task.updated_at) throw new Error("Task status version is unavailable");
    return {
      operation: "update_task_status", request, currentStatus: z.enum(TASK_STATUS_VALUES).parse(task.status), updatedAt: task.updated_at,
      taskTitle: task.title, projectId: task.project_id, projectName: task.project.name,
    };
  });
  register("add_task_comment", "Request a task comment", addTaskCommentActionInput, async (request) => {
    const task = await visibleTask(request.taskId, actor.studioId);
    return { operation: "add_task_comment", request, taskTitle: task.title, projectId: task.project_id, projectName: task.project.name };
  });
}
