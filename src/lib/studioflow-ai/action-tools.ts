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
import { readActionPreview, readActionStatus } from "./action-view";
import { studioFlowAppMeta } from "./apps";
import { isMcpCoverageV3Enabled, type AiIntegrationConfig } from "./config";
import { auditMcpTool, consumeOAuthRate, type McpActor } from "./oauth/store";
import { decideExecution, intentReference } from "./delegated-execution";
import type { DomainJson } from "./domain-tools";
import { describeExecutionConsequence, getExecutionPolicy } from "./execution-policy";
import { createReadToolRegistrar } from "./read-tools";
import { MCP_WRITE_SCOPE } from "./scopes";

const statusOutput = z.object({ id: z.uuid(), operation: z.string(), status: z.string(), result: z.json().optional() });
const previewOutput = z.object({
  summary: z.string(), fields: z.array(z.object({ label: z.string(), value: z.string() })),
  consequences: z.array(z.string()),
});
export const preparedOutput = statusOutput.extend({
  expiresAt: z.string().optional(), fingerprint: intentReference.shape.fingerprint.optional(),
  preview: previewOutput.optional(), instructions: z.string().optional(),
});

export const prepareInstructions = "Show the exact preview and consequences to the user. Ask them to confirm in this chat unless they already confirmed this exact preview through the app or the host. Only then call execute_action with its id and fingerprint. Call cancel_action if they decline. Reuse the same idempotency key on retries.";
export const directInstructions = "Performs the operation using the StudioFlow access delegated to this client. Use the host's confirmation when available and reuse the same idempotency key on retries.";
export const actionUnavailable = {
  isError: true, content: [{ type: "text" as const, text: "This StudioFlow action is unavailable with your current access or state." }],
};
export const actionRateLimited = {
  isError: true, content: [{ type: "text" as const, text: "Action requests are temporarily limited. Try again shortly." }],
};

export function actionResult<T extends z.infer<typeof statusOutput>>(output: T) {
  const pdf = z.object({ pdfResourceUri: z.string().regex(/^studioflow:\/\/proposals\/(project|crm)\/[0-9a-f-]{36}[.]pdf$/) })
    .safeParse(output.result).data;
  return {
    structuredContent: output,
    content: [
      { type: "text" as const, text: JSON.stringify(output) },
      ...(pdf ? [{ type: "resource_link" as const, uri: pdf.pdfResourceUri, name: "Commercial proposal.pdf", mimeType: "application/pdf" }] : []),
    ],
  };
}

export async function resolveActionIntent(
  config: AiIntegrationConfig,
  actor: McpActor,
  idempotencyKey: string,
  operation: string,
  request: DomainJson,
  action: Record<string, DomainJson> | null = null,
) {
  const { data, error } = await createAdminClient().rpc("ai_integration_prepare_execution", {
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
  if (error) throw new Error("Action request unavailable");
  const intent = data?.[0];
  return intent ? { intent: { id: intent.id, operation, status: intent.status, expiresAt: intent.expires_at, fingerprint: intent.fingerprint } } : null;
}

export async function presentActionIntent(
  config: AiIntegrationConfig,
  actor: McpActor,
  response: NonNullable<Awaited<ReturnType<typeof resolveActionIntent>>>,
  policy: "direct" | "prepare",
) {
  if (!response.intent) return response;
  const { id, operation, status, expiresAt, fingerprint } = response.intent;
  if (status !== "pending" || policy === "direct") {
    const recorded = status === "pending"
      ? await decideExecution(config, actor, { id, fingerprint }, true)
      : await readActionStatus(actor, id);
    return recorded ? actionResult(recorded) : actionUnavailable;
  }
  const fields = await readActionPreview(actor, operation, response.intent);
  const consequence = describeExecutionConsequence(operation);
  if (!fields || !consequence) return actionUnavailable;
  const preview = { ...fields, consequences: [consequence] };
  const output = { id, operation, status, expiresAt, fingerprint, preview, instructions: prepareInstructions };
  return { ...actionResult(output), _meta: { studioflowApproval: preview } };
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
  if (process.env.STUDIOFLOW_AI_ACTIONS_ENABLED !== "true") return;
  const isAdmin = membership.system_role === "admin";
  const registerRead = createReadToolRegistrar(server, {
    origin: config.origin,
    audit: (name, success) => auditMcpTool(actor.grantId, name, success),
  });
  if (actor.scopes.includes(MCP_WRITE_SCOPE)) {
    registerRead("get_action_status", "Check a StudioFlow action",
      "Read the recorded result of an action requested through this connection. Use the action ID returned by the write tool.",
      z.strictObject({ id: z.uuid() }), ({ id }) => readActionStatus(actor, id));
  }
  if (!actor.writeAllowed) return;

  for (const decision of ["execute", "cancel"] as const) {
    const execute = decision === "execute";
    server.registerTool(`${decision}_action`, {
      title: execute ? "Execute a prepared StudioFlow action" : "Cancel a prepared StudioFlow action",
      description: execute
        ? "Execute exactly the saved intent after the user has reviewed its preview and agreed in this chat. Supply only the returned ID and fingerprint. Reuse them on retries."
        : "Discard the saved intent when the user declines. Supply only the returned ID and fingerprint.",
      inputSchema: intentReference,
      outputSchema: statusOutput,
      annotations: { readOnlyHint: false, destructiveHint: execute, idempotentHint: true, openWorldHint: false },
    }, async (reference) => {
      const result = await decideExecution(config, actor, reference, execute).catch(() => null);
      return result ? actionResult(result) : actionUnavailable;
    });
  }

  function register<Input extends { idempotencyKey: string }>(
    operation: StudioFlowAction["operation"],
    title: string,
    inputSchema: z.ZodType<Input>,
    prepare: (request: Omit<Input, "idempotencyKey">) => Promise<StudioFlowAction>,
    series = false,
  ) {
    const policy = series ? "prepare" : getExecutionPolicy(operation);
    if (!policy) return;
    server.registerTool(series ? "prepare_calendar_series" : operation, {
      title,
      description: `${title}. ${policy === "prepare" ? prepareInstructions : directInstructions}`,
      inputSchema,
      outputSchema: preparedOutput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      ...(policy === "prepare" ? { _meta: studioFlowAppMeta("action_approval") } : {}),
    }, async ({ idempotencyKey, ...request }) => {
      try {
        // Keep worst-case payload creation below the 500/minute pruning batch.
        if (!await consumeOAuthRate("mcp:action-intents", 300)) return actionRateLimited;
        if (operation === "create_calendar_event" && Boolean("recurrenceRule" in request && request.recurrenceRule) !== series) {
          return { isError: true, content: [{ type: "text", text: series
            ? "Supply a recurrence rule, or use create_calendar_event for a single event."
            : "Use prepare_calendar_series to review a recurring calendar series before creating it." }] };
        }
        let prepared = await resolveActionIntent(config, actor, idempotencyKey, operation, z.json().parse(request));
        if (!prepared) {
          const action = await prepare(request);
          prepared = await resolveActionIntent(config, actor, idempotencyKey, operation, action.request, action);
        }
        if (!prepared) throw new Error("Action request unavailable");
        return await presentActionIntent(config, actor, prepared, policy);
      } catch {
        return actionUnavailable;
      }
    });
  }

  if (isAdmin) {
    register("create_task", "Create a project task", createTaskActionInput, async (request) => {
      const project = await visibleProject(request.projectId, actor.studioId);
      return { operation: "create_task", request, projectName: project.name };
    });
    const calendarAction = async (request: Omit<z.infer<typeof createCalendarEventActionInput>, "idempotencyKey">) => {
      const project = request.projectId ? await visibleProject(request.projectId, actor.studioId) : null;
      return { operation: "create_calendar_event" as const, request, ...(project ? { projectName: project.name } : {}) };
    };
    register("create_calendar_event", "Create a calendar event", createCalendarEventActionInput, calendarAction);
    if (isMcpCoverageV3Enabled()) {
      register("create_calendar_event", "Prepare a recurring calendar series", createCalendarEventActionInput, calendarAction, true);
    }
  }
  register("update_task_status", "Change a task status", updateStatusActionInput, async (request) => {
    const task = await visibleTask(request.taskId, actor.studioId);
    if (!isAdmin && task.assignee_id !== actor.userId) throw new Error("Task is not assigned to you");
    if (!task.updated_at) throw new Error("Task status version is unavailable");
    return {
      operation: "update_task_status", request, currentStatus: z.enum(TASK_STATUS_VALUES).parse(task.status), updatedAt: task.updated_at,
      taskTitle: task.title, projectId: task.project_id, projectName: task.project.name,
    };
  });
  register("add_task_comment", "Add a task comment", addTaskCommentActionInput, async (request) => {
    const task = await visibleTask(request.taskId, actor.studioId);
    return { operation: "add_task_comment", request, taskTitle: task.title, projectId: task.project_id, projectName: task.project.name };
  });
}
