import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { getAiIntegrationConfig, MCP_WRITE_SCOPE } from "@/lib/studioflow-ai/config";
import {
  authorizationRedirect, authorizeSchema, OAUTH_AUTHORIZE_PATH, parseRequestedScopes,
} from "@/lib/studioflow-ai/oauth/parameters";
import { consumeOAuthRate, issueAuthorizationCode, loadOAuthClient } from "@/lib/studioflow-ai/oauth/store";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

const authorizeDestination = authorizeSchema.pick({ client_id: true, redirect_uri: true, state: true });
const authorizationPageLifetime = 10 * 60_000;

function consentDeadline() {
  return Date.now() + authorizationPageLifetime;
}

function consentExpired(deadline: number) {
  return Date.now() > deadline;
}

async function getTenantSettings() {
  const { data, error } = await (await createClient()).rpc("ai_integration_get_settings");
  return error ? null : data?.[0] ?? null;
}

async function unavailable() {
  const t = await getTranslations("AiIntegrations");
  return (
    <main className="grid min-h-svh place-items-center bg-[var(--ui-surface-muted)] px-4 py-10">
      <Panel className="w-full max-w-lg p-6 sm:p-8">
        <h1 className="text-xl font-semibold text-[var(--ui-text)]">{t("consentTitle")}</h1>
        <p className="mt-2 text-sm text-[var(--ui-text-secondary)]">{t("consentUnavailable")}</p>
      </Panel>
    </main>
  );
}

export default async function AiConsentPage({
  searchParams,
}: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const config = getAiIntegrationConfig();
  if (!config) return unavailable();
  const params = await searchParams;
  const destination = authorizeDestination.safeParse(params);
  if (!destination.success) return unavailable();
  const client = await loadOAuthClient(destination.data.client_id).catch(() => null);
  if (!client?.redirects.includes(destination.data.redirect_uri)) return unavailable();
  const request = authorizeSchema.safeParse(params);
  if (!request.success) redirect(authorizationRedirect(config, destination.data, { error: "invalid_request" }));
  if (request.data.resource !== config.resource) {
    redirect(authorizationRedirect(config, request.data, { error: "invalid_target" }));
  }
  const scopes = parseRequestedScopes(request.data.scope);
  if (!scopes) redirect(authorizationRedirect(config, request.data, { error: "invalid_scope" }));
  const access = await resolveActiveStudioMembership();
  if (access.status === "UNAUTHENTICATED" || access.status === "AUTH_ERROR") {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(request.data)) {
      if (value !== undefined) query.set(key, value);
    }
    redirect(`/login?next=${encodeURIComponent(`${OAUTH_AUTHORIZE_PATH}?${query}`)}`);
  }
  if (access.status !== "ACTIVE_STUDIO") {
    redirect(authorizationRedirect(config, request.data, { error: "access_denied" }));
  }
  const settings = await getTenantSettings();
  if (!settings?.enabled) {
    redirect(authorizationRedirect(config, request.data, { error: "access_denied" }));
  }
  const offerWrite = scopes.includes(MCP_WRITE_SCOPE) && settings.write_enabled;

  const approvedRequest = request.data;
  const approvedScopeText = scopes.join(" ");
  const actor = {
    userId: access.membership.authenticatedUserId,
    studioId: access.membership.studio_id,
  };
  const deadline = consentDeadline();
  const issuer = config.origin;

  async function decide(form: FormData) {
    "use server";
    const liveConfig = getAiIntegrationConfig();
    if (!liveConfig || issuer !== liveConfig.origin || (await headers()).get("Origin") !== issuer) {
      return;
    }
    const destination = (outcome: { code: string } | { error: string }) =>
      authorizationRedirect(liveConfig, approvedRequest, outcome);
    const freshClient = await loadOAuthClient(approvedRequest.client_id).catch(() => null);
    if (!freshClient?.redirects.includes(approvedRequest.redirect_uri)) return;
    if (form.get("decision") !== "allow" || consentExpired(deadline)) {
      redirect(destination({ error: "access_denied" }));
    }
    const fresh = await resolveActiveStudioMembership();
    if (fresh.status !== "ACTIVE_STUDIO" ||
      fresh.membership.authenticatedUserId !== actor.userId ||
      fresh.membership.studio_id !== actor.studioId ||
      liveConfig.resource !== approvedRequest.resource) {
      redirect(destination({ error: "access_denied" }));
    }
    const liveScopes = parseRequestedScopes(approvedRequest.scope);
    if (!liveScopes || liveScopes.join(" ") !== approvedScopeText) {
      redirect(destination({ error: "invalid_scope" }));
    }
    const status = await getTenantSettings();
    const wantsWrite = form.get("allowWrite") === "yes";
    if (!status?.enabled || (wantsWrite && (!offerWrite || !status.write_enabled))) {
      redirect(destination({ error: "access_denied" }));
    }
    const grantedScopes = wantsWrite ? liveScopes : liveScopes.filter((scope) => scope !== MCP_WRITE_SCOPE);
    if (!await consumeOAuthRate(`oauth:consent:${actor.userId}`, 15).catch(() => false)) {
      redirect(destination({ error: "temporarily_unavailable" }));
    }
    let code: string | null;
    try {
      code = await issueAuthorizationCode(liveConfig, approvedRequest, grantedScopes, actor);
    } catch {
      redirect(destination({ error: "temporarily_unavailable" }));
    }
    if (!code) redirect(destination({ error: "access_denied" }));
    redirect(destination({ code }));
  }

  const t = await getTranslations("AiIntegrations");
  const callbackHost = new URL(approvedRequest.redirect_uri).host;
  return (
    <main className="grid min-h-svh place-items-center bg-[var(--ui-surface-muted)] px-4 py-10">
      <Panel className="w-full max-w-lg space-y-5 p-6 sm:p-8">
        <header className="space-y-1">
          <h1 className="text-xl font-semibold text-[var(--ui-text)]">{t("consentTitle")}</h1>
          <p className="break-words text-sm text-[var(--ui-text-secondary)]">
            {client.label} · {callbackHost} · {access.membership.studioName}
          </p>
        </header>
        <section className="space-y-2 border-t border-[var(--ui-border)] pt-4">
          <h2 className="text-sm font-medium text-[var(--ui-text)]">{t("consentPermissions")}</h2>
          <ul className="list-disc space-y-1 ps-5 text-sm text-[var(--ui-text-secondary)]">
            <li>{t("consentRead")}</li>
          </ul>
        </section>
        <form action={decide} className="space-y-4">
          {offerWrite ? <label className="flex items-start gap-3 rounded-md bg-[var(--ui-surface-subtle)] p-3 text-sm text-[var(--ui-text)]">
            <input type="checkbox" name="allowWrite" value="yes" aria-label={t("consentWriteOptIn")}
              aria-describedby="oauth-write-description" className="mt-1 size-4 shrink-0 accent-[var(--ui-action-primary)]" />
            <span><span className="block font-medium">{t("consentWriteOptIn")}</span><span id="oauth-write-description" className="mt-1 block text-[var(--ui-text-secondary)]">{t("consentWrite")}</span></span>
          </label> : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="submit" name="decision" value="deny" variant="outline">{t("consentDeny")}</Button>
            <Button type="submit" name="decision" value="allow">{t("consentAllow")}</Button>
          </div>
        </form>
      </Panel>
    </main>
  );
}
