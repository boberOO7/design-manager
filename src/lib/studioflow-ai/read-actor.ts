import "server-only";

import { createHmac, createPrivateKey, sign } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { delegatedReadClient } from "@/lib/supabase/delegated-read-context";
import type { ApplicationDatabase } from "@/types/application-database";
import { isLoopback } from "./config";

const signingJwk = z.object({
  kty: z.literal("EC"),
  crv: z.literal("P-256"),
  kid: z.string().min(1),
  x: z.string().min(1),
  y: z.string().min(1),
  d: z.string().min(1),
});
const delegatedReadRpcs = new Set(["/rest/v1/rpc/get_personal_task_ids"]);

function encode(value: object) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function mintUserAssertion(supabaseUrl: URL, userId: string) {
  const now = Math.floor(Date.now() / 1000);
  const payload = encode({
    sub: z.uuid().parse(userId),
    iss: new URL("/auth/v1", supabaseUrl).href,
    aud: "authenticated",
    role: "authenticated",
    iat: now,
    exp: now + 90,
  });

  const configuredJwk = process.env.STUDIOFLOW_AI_SUPABASE_SIGNING_JWK;
  if (configuredJwk) {
    const key = signingJwk.parse(JSON.parse(configuredJwk));
    const message = `${encode({ alg: "ES256", typ: "JWT", kid: key.kid })}.${payload}`;
    const privateKey = createPrivateKey({ key, format: "jwk" });
    const signature = sign("sha256", Buffer.from(message), { key: privateKey, dsaEncoding: "ieee-p1363" });
    return `${message}.${signature.toString("base64url")}`;
  }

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

/** Accept only an actor selected by the validated OAuth credential or by a trusted worker. */
export async function withAiReadActor<T>(
  actor: { userId: string; studioId: string },
  callback: (membership: NonNullable<Awaited<ReturnType<typeof resolveMembership>>>) => Promise<T>,
) {
  const base = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
  const apiKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!apiKey) throw new Error("StudioFlow AI actor connection is unavailable");
  const token = mintUserAssertion(base, actor.userId);
  const client = createClient<ApplicationDatabase>(base.href, apiKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      headers: { Authorization: `Bearer ${token}` },
      fetch: readOnlySupabaseFetch(base.origin),
    },
  });

  return delegatedReadClient.run(client, async () => {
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
