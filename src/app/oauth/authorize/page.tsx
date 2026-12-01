import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { getAiIntegrationConfig, MCP_READ_SCOPE, MCP_WRITE_SCOPE } from "@/lib/studioflow-ai/config";
import {
  hasFinanceWritePrerequisites, MCP_FINANCE_WRITE_SCOPE, sensitiveScopeOptions, type AiScope,
} from "@/lib/studioflow-ai/scopes";
import {
  authorizationRedirect, authorizeSchema, matchesOAuthRedirect, OAUTH_AUTHORIZE_PATH, parseRequestedScopes,
} from "@/lib/studioflow-ai/oauth/parameters";
import { consumeOAuthRate, issueAuthorizationCode, loadOAuthClient } from "@/lib/studioflow-ai/oauth/store";
import { canAdminConnect } from "@/lib/studioflow-ai/oauth/native-session";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

const authorizeDestination = authorizeSchema.pick({ client_id: true, redirect_uri: true, state: true });
const authorizationPageLifetime = 10 * 60_000;
const consentErrors = {
  request: ["invalid_request", "consentInvalidRequest"],
  client: ["invalid_request", "consentInvalidClient"],
  target: ["invalid_target", "consentWrongServer"],
  scope: ["invalid_scope", "consentInvalidScope"],
  membership: ["access_denied", "consentMembershipRequired"],
  disabled: ["access_denied", "unavailable"],
  admin: ["access_denied", "administratorRequired"],
  native: ["access_denied", "endpointUnavailable"],
  expired: ["access_denied", "consentExpired"],
  retry: ["temporarily_unavailable", "consentRetry"],
} as const;
type ConsentError = keyof typeof consentErrors;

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

async function failure(reason: ConsentError, returnToClient?: (error: string) => string) {
  const t = await getTranslations("AiIntegrations");
  const [error, message] = consentErrors[reason];
  return (
    <main className="grid min-h-svh place-items-center bg-[var(--ui-surface-muted)] px-4 py-10">
      <Panel className="w-full max-w-lg p-6 sm:p-8">
        <h1 className="text-xl font-semibold text-[var(--ui-text)]">{t("consentTitle")}</h1>
        <p className="mt-2 text-sm text-[var(--ui-text-secondary)]">{t(message)}</p>
        <div className="mt-5 flex flex-wrap gap-2">
          {returnToClient ? <Button asChild>
            <a href={returnToClient(error)}>{t("consentReturn")}</a>
          </Button> : null}
          <Button asChild variant={returnToClient ? "outline" : "default"}>
            <Link href="/settings/ai-integrations">{t("title")}</Link>
          </Button>
        </div>
      </Panel>
    </main>
  );
}

export default async function AiConsentPage({
  searchParams,
}: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const config = getAiIntegrationConfig();
  if (!config) return failure("retry");
  const params = await searchParams;
  const destination = authorizeDestination.safeParse(params);
  if (!destination.success) return failure("request");
  let client;
  try {
    client = await loadOAuthClient(destination.data.client_id);
  } catch {
    return failure("retry");
  }
  if (!client || !matchesOAuthRedirect(client, destination.data.redirect_uri)) return failure("client");
  const returnToClient = (error: string) => authorizationRedirect(config, destination.data, { error });
  const request = authorizeSchema.safeParse(params);
  if (!request.success) return failure("request", returnToClient);
  if (request.data.resource !== config.resource) return failure("target", returnToClient);
  const requestedScopes = parseRequestedScopes(request.data.scope);
  if (!requestedScopes) return failure("scope", returnToClient);
  if (params.outcome === "expired" || params.outcome === "retry") return failure(params.outcome, returnToClient);
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(request.data)) {
    if (value !== undefined) query.set(key, value);
  }
  const consentUrl = `${OAUTH_AUTHORIZE_PATH}?${query}`;
  const access = await resolveActiveStudioMembership();
  if (access.status === "UNAUTHENTICATED") redirect(`/login?next=${encodeURIComponent(consentUrl)}`);
  if (access.status === "AUTH_ERROR") return failure("retry", returnToClient);
  if (access.status !== "ACTIVE_STUDIO") return failure("membership", returnToClient);
  if (access.membership.system_role !== "admin") return failure("admin", returnToClient);
  const approvedRequest = request.data;
  const actor = {
    userId: access.membership.authenticatedUserId,
    studioId: access.membership.studio_id,
  };
  const [settings, permitted] = await Promise.all([getTenantSettings(), canAdminConnect(config, actor).catch(() => null)]);
  if (!settings || permitted === null) return failure("retry", returnToClient);
  if (!settings.enabled) return failure("disabled", returnToClient);
  if (!permitted) return failure("native", returnToClient);
  const canConsentToActions = settings.write_enabled && requestedScopes.includes(MCP_WRITE_SCOPE);
  const scopeOptions = sensitiveScopeOptions.filter(({ scope, adminOnly }) =>
    requestedScopes.includes(scope) && (!adminOnly || access.membership.system_role === "admin")
      && (scope !== MCP_FINANCE_WRITE_SCOPE || canConsentToActions));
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
    if (!freshClient || !matchesOAuthRedirect(freshClient, approvedRequest.redirect_uri)) {
      redirect(`${consentUrl}&outcome=retry`);
    }
    if (form.get("decision") !== "allow") redirect(destination({ error: "access_denied" }));
    if (consentExpired(deadline)) redirect(`${consentUrl}&outcome=expired`);
    const fresh = await resolveActiveStudioMembership();
    if (fresh.status !== "ACTIVE_STUDIO" ||
      fresh.membership.authenticatedUserId !== actor.userId ||
      fresh.membership.studio_id !== actor.studioId ||
      liveConfig.resource !== approvedRequest.resource) {
      redirect(`${consentUrl}&outcome=expired`);
    }
    if (fresh.membership.system_role !== "admin") redirect(destination({ error: "access_denied" }));
    const scopes = parseRequestedScopes(approvedRequest.scope);
    if (!scopes) {
      redirect(destination({ error: "invalid_scope" }));
    }
    const [status, allowed] = await Promise.all([getTenantSettings(), canAdminConnect(liveConfig, actor).catch(() => null)]);
    if (!status || allowed === null) redirect(`${consentUrl}&outcome=retry`);
    if (!status.enabled || !allowed) redirect(consentUrl);
    const wantsActions = form.get("allowActions") === "on";
    if (wantsActions && (!canConsentToActions || !status.write_enabled || !scopes.includes(MCP_WRITE_SCOPE))) {
      redirect(destination({ error: "invalid_scope" }));
    }
    const consented: AiScope[] = [MCP_READ_SCOPE];
    if (wantsActions) consented.push(MCP_WRITE_SCOPE);
    for (const { scope, adminOnly } of scopeOptions) {
      if (form.get(scope) !== "on") continue;
      if (!scopes.includes(scope) || (adminOnly && fresh.membership.system_role !== "admin")) {
        redirect(destination({ error: "invalid_scope" }));
      }
      consented.push(scope);
    }
    if (!hasFinanceWritePrerequisites(consented)) redirect(destination({ error: "invalid_scope" }));
    if (!await consumeOAuthRate(`oauth:consent:${actor.userId}`, 15).catch(() => false)) {
      redirect(`${consentUrl}&outcome=retry`);
    }
    let code: string | null;
    try {
      code = await issueAuthorizationCode(liveConfig, approvedRequest, actor, consented);
    } catch {
      redirect(`${consentUrl}&outcome=retry`);
    }
    if (!code) redirect(`${consentUrl}&outcome=expired`);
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
        <form action={decide} className="space-y-4">
          <fieldset className="space-y-3 border-t border-[var(--ui-border)] pt-3">
            <legend className="pe-2 text-sm font-medium text-[var(--ui-text)]">{t("consentPermissions")}</legend>
            <p className="text-sm text-[var(--ui-text-secondary)]">{t("consentRead")}</p>
            {canConsentToActions ? <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-[var(--ui-border)] p-3 text-sm text-[var(--ui-text)]">
              <input type="checkbox" name="allowActions" className="mt-0.5 size-4 shrink-0 accent-[var(--ui-action-primary)]" />
              <span>
                <span className="block font-medium">{t("consentWriteOptIn")}</span>
                <span className="block text-[var(--ui-text-secondary)]">{t("consentWrite")}</span>
              </span>
            </label> : null}
          </fieldset>
          {scopeOptions.map(({ scope, label, help }) => <label key={scope} className="flex items-start gap-3 text-sm text-[var(--ui-text)]">
            <input type="checkbox" name={scope} className="mt-0.5 size-4 shrink-0 accent-[var(--ui-action-primary)]" />
            <span>
              <span className="block font-medium">{t(label)}</span>
              <span className="block text-[var(--ui-text-secondary)]">{t(help)}</span>
            </span>
          </label>)}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="submit" name="decision" value="deny" variant="outline">{t("consentDeny")}</Button>
            <Button type="submit" name="decision" value="allow">{t("consentAllow")}</Button>
          </div>
        </form>
      </Panel>
    </main>
  );
}
