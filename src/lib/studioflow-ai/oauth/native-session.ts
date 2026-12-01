import "server-only";

import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createClient as createBrowserSessionClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { type AiIntegrationConfig, isLoopback } from "../config";

const consentPath = "/oauth/supabase-consent";
const callbackPath = "/oauth/supabase-return";
const delegationSubject = "00000000-0000-0000-0000-000000000001";
const nativeScope = "email";

const nativeEnvironment = z.object({
  clientId: z.uuid(),
  clientSecret: z.string().min(32).max(512),
  key: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  apiKey: z.string().min(1),
  apiUrl: z.url(),
});

const upstreamTokens = z.object({
  access_token: z.string().min(1).max(8192),
  refresh_token: z.string().min(1).max(512),
});
const nativeTokenResponse = upstreamTokens.extend({
  token_type: z.string().toLowerCase().pipe(z.literal("bearer")),
  id_token: z.never().optional(),
});
const delegatedClaims = z.object({
  iss: z.string(),
  aud: z.union([z.literal("authenticated"), z.tuple([z.literal("authenticated")])]),
  sub: z.literal(delegationSubject),
  role: z.literal("studioflow_mcp"),
  scope: z.literal(nativeScope),
  client_id: z.uuid(),
  session_id: z.uuid(),
  studioflow_actor_id: z.uuid(),
  exp: z.number().int().positive(),
});

type Tokens = z.infer<typeof upstreamTokens>;
type Actor = { userId: string; studioId: string };

function nativeConfig(config: AiIntegrationConfig) {
  const parsed = nativeEnvironment.safeParse({
    clientId: process.env.STUDIOFLOW_AI_SUPABASE_OAUTH_CLIENT_ID,
    clientSecret: process.env.STUDIOFLOW_AI_SUPABASE_OAUTH_CLIENT_SECRET,
    key: process.env.STUDIOFLOW_AI_DELEGATION_KEY,
    apiKey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    apiUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
  });
  if (!parsed.success) return null;
  const { key: encodedKey, apiUrl, ...settings } = parsed.data;
  const api = new URL(apiUrl);
  const key = Buffer.from(encodedKey, "base64url");
  if (api.username || api.password || api.pathname !== "/" || api.search || api.hash
    || key.length !== 32 || key.toString("base64url") !== encodedKey
    || (api.protocol !== "https:" && !(config.loopback && isLoopback(api.hostname) && api.protocol === "http:"))) return null;
  return {
    ...settings, key, api,
    auth: new URL("/auth/v1", api).href,
    callback: new URL(callbackPath, config.origin).href,
  };
}

type NativeConfig = NonNullable<ReturnType<typeof nativeConfig>>;

export async function canAdminConnect(config: AiIntegrationConfig, actor: Actor) {
  const native = nativeConfig(config);
  if (!native) return false;
  const { data, error } = await createAdminClient().rpc("ai_integration_admin_allows", {
    p_user_id: actor.userId, p_studio_id: actor.studioId, p_native_client_id: native.clientId,
  });
  if (error) throw new Error("StudioFlow could not verify administrator access");
  return data === true;
}

async function requestTokens(config: NativeConfig, form: Record<string, string>) {
  const authorization = "Basic " + Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64");
  const response = await fetch(`${config.auth}/oauth/token`, {
    method: "POST",
    headers: { Authorization: authorization, apikey: config.apiKey, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form), redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("Supabase could not issue a delegated session");
  return nativeTokenResponse.parse(await response.json());
}

async function verifyAccessToken(config: NativeConfig, token: string, userId: string, expectedSessionId?: string) {
  const client = createClient(config.api.href, config.apiKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store", redirect: "error",
      signal: AbortSignal.timeout(10_000) }) },
  });
  const { data, error } = await client.auth.getClaims(token);
  const parsed = delegatedClaims.safeParse(data?.claims);
  if (error || data?.header.alg !== "ES256" || typeof data.header.kid !== "string" || !parsed.success
    || parsed.data.iss !== config.auth || parsed.data.client_id !== config.clientId
    || parsed.data.studioflow_actor_id !== userId || parsed.data.exp * 1000 <= Date.now()
    || (expectedSessionId !== undefined && parsed.data.session_id !== expectedSessionId)) {
    throw new Error("Supabase returned an invalid delegated access token");
  }
  return { id: parsed.data.session_id, accessExpiresAt: new Date(parsed.data.exp * 1000).toISOString() };
}

function encryptionContext(config: NativeConfig, session: { id: string; userId: string }) {
  return Buffer.from(`studioflow:mcp:native-session:v1:${config.clientId}:${session.userId}:${session.id}`);
}

function seal(config: NativeConfig, tokens: Tokens, session: { id: string; userId: string }) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", config.key, nonce);
  cipher.setAAD(encryptionContext(config, session));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(upstreamTokens.parse(tokens)), "utf8"), cipher.final()]);
  return [nonce, cipher.getAuthTag(), encrypted].map((part) => part.toString("base64url")).join(".");
}

function open(config: NativeConfig, envelope: string, session: { id: string; userId: string }) {
  const [nonce, tag, encrypted] = z.tuple([
    z.string().regex(/^[A-Za-z0-9_-]{16}$/),
    z.string().regex(/^[A-Za-z0-9_-]{22}$/),
    z.string().regex(/^[A-Za-z0-9_-]+$/),
  ]).parse(envelope.split(".")).map((part) => Buffer.from(part, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", config.key, nonce, { authTagLength: 16 });
  decipher.setAAD(encryptionContext(config, session));
  decipher.setAuthTag(tag);
  return upstreamTokens.parse(JSON.parse(Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8")));
}

function bridgeKey(config: NativeConfig, id: string) {
  return createHmac("sha256", config.key).update(`studioflow:mcp:read-proof:v1:${config.clientId}:${id}`).digest();
}

export async function createNativeSession(config: AiIntegrationConfig, actor: Actor) {
  const native = nativeConfig(config);
  if (!native) throw new Error("StudioFlow native OAuth is unavailable");
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(32).toString("base64url");
  const authorization = new URL(`${native.auth}/oauth/authorize`);
  authorization.search = new URLSearchParams({
    client_id: native.clientId, redirect_uri: native.callback, response_type: "code", scope: nativeScope,
    state, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
  }).toString();
  const response = await fetch(authorization, {
    headers: { apikey: native.apiKey }, redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(10_000),
  });
  const location = new URL(response.headers.get("Location") ?? "", config.origin);
  const authorizationId = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/).parse(location.searchParams.get("authorization_id"));
  if (response.status !== 302 || location.origin !== config.origin || location.pathname !== consentPath
    || location.username || location.password || location.hash || location.searchParams.size !== 1) {
    throw new Error("Unexpected Supabase OAuth consent destination");
  }

  // The outer server action already verified a normal browser user and recorded
  // an explicit decision. Only that cookie-backed client can approve this flow.
  const browser = await createBrowserSessionClient();
  const { data, error } = await browser.auth.oauth.getAuthorizationDetails(authorizationId);
  if (error || !data) throw new Error("Supabase could not verify the OAuth authorization");
  let redirectUrl: string;
  if ("redirect_url" in data) {
    redirectUrl = data.redirect_url;
  } else {
    if (data.client.id !== native.clientId || data.redirect_uri !== native.callback || data.scope !== nativeScope) {
      throw new Error("Supabase OAuth request binding changed");
    }
    const approved = await browser.auth.oauth.approveAuthorization(authorizationId, { skipBrowserRedirect: true });
    if (approved.error || !approved.data) throw new Error("Supabase did not approve the OAuth authorization");
    redirectUrl = approved.data.redirect_url;
  }
  const callback = new URL(redirectUrl);
  const code = z.string().min(1).max(1024).parse(callback.searchParams.get("code"));
  const callbackState = callback.searchParams.get("state");
  if (callback.searchParams.size !== 2 || callbackState !== state || callback.hash) {
    throw new Error("Supabase OAuth callback binding changed");
  }
  callback.search = "";
  if (callback.href !== native.callback) throw new Error("Unexpected Supabase OAuth callback");

  const tokens = await requestTokens(native, { grant_type: "authorization_code", code,
    redirect_uri: native.callback, code_verifier: verifier });
  const session = await verifyAccessToken(native, tokens.access_token, actor.userId);
  return {
    ...session,
    nativeClientId: native.clientId,
    proofKey: bridgeKey(native, session.id).toString("hex"),
    encryptedTokens: seal(native, tokens, { ...session, userId: actor.userId }),
  };
}

export async function loadNativeSession(config: AiIntegrationConfig, grantId: string, userId: string) {
  const native = nativeConfig(config);
  if (!native) return null;
  const { data, error } = await createAdminClient().rpc("ai_integration_read_delegated_session", { p_grant_id: grantId });
  if (error) throw new Error("StudioFlow could not access the delegated session");
  const row = data?.[0];
  if (!row || row.user_id !== userId || row.native_client_id !== native.clientId) return null;
  return {
    native, userId, grantId, id: row.native_session_id,
    encryptedTokens: row.encrypted_tokens, accessExpiresAt: row.access_expires_at,
  };
}

export type NativeSession = NonNullable<Awaited<ReturnType<typeof loadNativeSession>>>;

export async function refreshNativeSession(session: NativeSession, minimumLifetimeSeconds: number) {
  if (Date.parse(session.accessExpiresAt) > Date.now() + minimumLifetimeSeconds * 1000) return true;
  const tokens = open(session.native, session.encryptedTokens, session);
  const refreshed = await requestTokens(session.native, { grant_type: "refresh_token", refresh_token: tokens.refresh_token });
  const verified = await verifyAccessToken(session.native, refreshed.access_token, session.userId, session.id);
  if (Date.parse(verified.accessExpiresAt) <= Date.now() + minimumLifetimeSeconds * 1000) return false;
  const { data, error } = await createAdminClient().rpc("ai_integration_store_delegated_refresh", {
    p_grant_id: session.grantId, p_native_session_id: session.id, p_previous_expiry: session.accessExpiresAt,
    p_encrypted_tokens: seal(session.native, refreshed, session), p_access_expires_at: verified.accessExpiresAt,
  });
  if (error) throw new Error("StudioFlow could not save the delegated refresh");
  return data === true;
}

export async function nativeReadCredentials(session: NativeSession) {
  const tokens = open(session.native, session.encryptedTokens, session);
  await verifyAccessToken(session.native, tokens.access_token, session.userId, session.id);
  const key = bridgeKey(session.native, session.id);
  return {
    token: tokens.access_token,
    proveRead(method: string, path: string) {
      const epoch = Math.floor(Date.now() / 1000);
      const mac = createHmac("sha256", key).update(`${epoch}\n${method}\n${path}`).digest("hex");
      return `${epoch}.${mac}`;
    },
  };
}
