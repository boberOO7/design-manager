import "server-only";

import { createHmac } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { delegatedReadClient } from "@/lib/supabase/delegated-read-context";
import type { ApplicationDatabase } from "@/types/application-database";
import { isLoopback } from "./config";
import type { McpActor } from "./oauth/store";
import { nativeReadCredentials } from "./oauth/native-session";

const delegatedReadRpcs = new Set([
  "/rest/v1/rpc/get_personal_task_ids",
  "/rest/v1/rpc/get_calendar_coworker_availability",
  "/rest/v1/rpc/get_work_log_aggregation",
  "/rest/v1/rpc/get_work_calendar_override_keys",
]);

function encode(value: object) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function mintLocalActionAssertion(supabaseUrl: URL, userId: string, actionId: string) {
  const now = Math.floor(Date.now() / 1000);
  const payload = encode({
    sub: z.uuid().parse(userId),
    iss: new URL("/auth/v1", supabaseUrl).href,
    aud: "authenticated",
    role: "authenticated",
    iat: now,
    exp: now + 90,
    studioflow_ai_action: z.uuid().parse(actionId),
  });

  const localKey = process.env.STUDIOFLOW_AI_LOCAL_JWT_SECRET;
  if (!localKey || !isLoopback(supabaseUrl.hostname) || localKey.length < 32) {
    throw new Error("StudioFlow AI actor signing is unavailable");
  }
  const message = `${encode({ alg: "HS256", typ: "JWT" })}.${payload}`;
  return `${message}.${createHmac("sha256", localKey).update(message).digest("base64url")}`;
}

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
type ApprovedOperation = "create_task" | "update_task_status" | "add_task_comment" | "create_calendar_event";
const permittedMutations: Record<ApprovedOperation, string> = {
  create_task: "POST /rest/v1/rpc/create_task_with_checklist",
  update_task_status: "PATCH /rest/v1/tasks",
  add_task_comment: "POST /rest/v1/task_comments",
  create_calendar_event: "POST /rest/v1/rpc/create_calendar_event_with_invites",
};

function actionSupabaseFetch(origin: string, operation: ApprovedOperation): typeof fetch {
  const read = readOnlySupabaseFetch(origin);
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (method === "GET" || method === "HEAD") return read(input, init);
    const endpoint = `${method} ${url.pathname}`;
    const needsStageConfiguration = operation === "create_task" || operation === "update_task_status";
    if (url.origin !== origin || (
      endpoint !== permittedMutations[operation]
      && !(needsStageConfiguration && endpoint === "POST /rest/v1/rpc/get_project_stage_configuration")
    )) throw new Error("The approved StudioFlow action cannot use this endpoint");
    return fetch(input, { ...init, redirect: "error", cache: "no-store" });
  };
}

export async function withApprovedAiAction<T>(
  actor: Actor,
  action: { id: string; operation: ApprovedOperation },
  callback: () => Promise<T>,
) {
  const base = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
  const apiKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!apiKey) throw new Error("StudioFlow AI actor connection is unavailable");
  const token = mintLocalActionAssertion(base, actor.userId, action.id);
  const client = createClient<ApplicationDatabase>(base.href, apiKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      headers: { Authorization: `Bearer ${token}` },
      fetch: actionSupabaseFetch(base.origin, action.operation),
    },
  });

  return delegatedReadClient.run({ client }, async () => {
    const membership = await resolveMembership(actor);
    if (!membership) return { authorized: false as const };
    return { authorized: true as const, value: await callback() };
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
