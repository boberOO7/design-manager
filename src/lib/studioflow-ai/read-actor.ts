import "server-only";

import { createClient } from "@supabase/supabase-js";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { delegatedReadClient } from "@/lib/supabase/delegated-read-context";
import { createCookieClient } from "@/lib/supabase/server";
import type { ApplicationDatabase } from "@/types/application-database";
import type { StudioFlowAction } from "./action-inputs";
import type { DomainAction } from "./domain-tools";
import type { McpActor } from "./oauth/store";
import { nativeReadCredentials } from "./oauth/native-session";

const delegatedReadRpcs = new Set([
  "/rest/v1/rpc/get_personal_task_ids",
  "/rest/v1/rpc/get_calendar_coworker_availability",
  "/rest/v1/rpc/get_work_log_aggregation",
  "/rest/v1/rpc/get_work_calendar_override_keys",
  "/rest/v1/rpc/get_finance_mcp_actuals",
  "/rest/v1/rpc/get_finance_mcp_profitability",
  "/rest/v1/rpc/get_finance_mcp_reversal_preview",
  "/rest/v1/rpc/get_studio_feedback_summary",
  "/rest/v1/rpc/get_mcp_project_proposal_source",
  "/rest/v1/rpc/get_project_stage_configuration",
  "/rest/v1/rpc/get_project_member_removal_impact",
]);

export function readOnlySupabaseFetch(origin: string, fetcher: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const allowedPath = url.pathname === "/auth/v1/user"
      || /^\/rest\/v1\/[a-z][a-z0-9_]*$/.test(url.pathname)
      || delegatedReadRpcs.has(url.pathname);
    if (url.origin !== origin || !allowedPath || (method !== "GET" && method !== "HEAD")) {
      throw new Error("The delegated Supabase connection only supports reads");
    }
    return fetcher(input, { ...init, redirect: "error", cache: "no-store" });
  };
}

export async function withAiReadActor<T>(
  actor: McpActor,
  callback: (membership: NonNullable<Awaited<ReturnType<typeof resolveMembership>>>) => Promise<T>,
) {
  const session = actor.delegation;
  const { token, proveRead } = await nativeReadCredentials(session);
  const fetchRead = readOnlySupabaseFetch(session.native.api.origin, async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (!url.pathname.startsWith("/rest/v1/")) throw new Error("Delegated reads require the Data API gate");
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    headers.set("x-studioflow-delegated-read", proveRead(method, url.pathname.slice("/rest/v1".length)));
    return fetch(input, { ...init, headers });
  });
  const client = createClient<ApplicationDatabase>(session.native.api.href, session.native.apiKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` }, fetch: fetchRead },
  });
  return delegatedReadClient.run({ client, userId: actor.userId }, async () => {
    const membership = await resolveMembership(actor);
    if (!membership) return { authorized: false as const };
    return { authorized: true as const, value: await callback(membership) };
  });
}

type Actor = { userId: string; studioId: string };
type ApprovedOperation = StudioFlowAction["operation"];
const permittedMutations: Record<ApprovedOperation, string> = {
  create_task: "POST /rest/v1/rpc/create_task_with_checklist",
  update_task_status: "PATCH /rest/v1/tasks",
  add_task_comment: "POST /rest/v1/task_comments",
  create_calendar_event: "POST /rest/v1/rpc/create_calendar_event_with_invites",
};

export function actionSupabaseFetch(
  origin: string,
  action: { id: string; operation: string; ticket: string; endpoint?: DomainAction["endpoint"] },
  fetcher: typeof fetch = fetch,
): typeof fetch {
  const read = readOnlySupabaseFetch(origin, fetcher);
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (method === "GET" || method === "HEAD") return read(input, init);
    const endpoint = `${method} ${url.pathname}`;
    const needsStageConfiguration = action.operation === "create_task" || action.operation === "update_task_status";
    if (url.origin !== origin) throw new Error("The approved StudioFlow action cannot use this origin");
    if ((needsStageConfiguration && endpoint === "POST /rest/v1/rpc/get_project_stage_configuration")
      || (endpoint === "POST /auth/v1/token" && url.searchParams.get("grant_type") === "refresh_token")) {
      return fetcher(input, { ...init, redirect: "error", cache: "no-store" });
    }
    const allowedEndpoint = action.endpoint ?? Object.entries(permittedMutations)
      .find(([operation]) => operation === action.operation)?.[1];
    if (endpoint !== allowedEndpoint) {
      throw new Error("The approved StudioFlow action cannot use this endpoint");
    }
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set("x-studioflow-approved-action", `${action.id}.${action.ticket}`);
    return fetcher(input, { ...init, headers, redirect: "error", cache: "no-store" });
  };
}

export async function withApprovedAiAction<T>(
  actor: Actor,
  action: { id: string; operation: string; ticket: string; endpoint?: DomainAction["endpoint"] },
  callback: (membership: NonNullable<Awaited<ReturnType<typeof resolveMembership>>>) => Promise<T>,
) {
  const base = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
  const client = await createCookieClient(actionSupabaseFetch(base.origin, action));

  return delegatedReadClient.run({ client }, async () => {
    const membership = await resolveMembership(actor);
    if (!membership) return { authorized: false as const };
    return { authorized: true as const, value: await callback(membership) };
  });
}

async function resolveMembership(actor: { userId: string; studioId: string }) {
  const access = await resolveActiveStudioMembership();
  if (
    access.status !== "ACTIVE_STUDIO"
    || access.membership.authenticatedUserId !== actor.userId
    || access.membership.studio_id !== actor.studioId
  ) return null;
  return access.membership;
}
