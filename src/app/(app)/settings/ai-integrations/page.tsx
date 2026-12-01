import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { PlugZap } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { Panel } from "@/components/ui/panel";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { createClient } from "@/lib/supabase/server";
import { areAiActionsEnabled, getAiIntegrationConfig } from "@/lib/studioflow-ai/config";
import { MCP_FINANCE_WRITE_SCOPE, MCP_WRITE_SCOPE, sensitiveScopeOptions } from "@/lib/studioflow-ai/scopes";
import { pilotAllows } from "@/lib/studioflow-ai/oauth/native-session";
import { DomainMessages } from "@/i18n/domain-messages";
import { AiIntegrationEnableForm, AiIntegrationRevokeForm, AiIntegrationWriteForm } from "./ai-integration-controls";
import { DailyDigestControls } from "./daily-digest-controls";
import { ClientSetup } from "./client-setup";
import { IntegrationClientIcon, integrationClientProvider } from "./integration-client";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("AiIntegrations");
  return { title: t("title") };
}

export default async function AiIntegrationsPage() {
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") redirect("/dashboard");
  const [t, format] = await Promise.all([getTranslations("AiIntegrations"), getFormatter()]);
  const config = getAiIntegrationConfig();
  const client = await createClient();
  const [{ data: settings, error: settingsError }, { data: grants, error: grantsError }, { data: digestPreference, error: digestPreferenceError }] = await Promise.all([
    client.rpc("ai_integration_get_settings"),
    client.rpc("ai_integration_list_grants"),
    client.rpc("ai_integration_get_digest_preference"),
  ]);
  const isAdmin = access.membership.system_role === "admin";
  const enabled = !settingsError && settings?.[0]?.enabled === true;
  const canManageActions = enabled && config && areAiActionsEnabled();
  const pilotAccess = config && enabled ? await pilotAllows(config, {
    userId: access.membership.authenticatedUserId,
    studioId: access.membership.studio_id,
  }).catch(() => null) : false;
  const canConnect = Boolean(config && enabled && pilotAccess);
  const visibleGrants = grantsError ? [] : grants ?? [];
  const isConnected = (grant: (typeof visibleGrants)[number]) =>
    canConnect && grant.resource === config?.resource && grant.is_usable;
  const connectedProviders = new Set(visibleGrants.flatMap((grant) => {
    const provider = integrationClientProvider(grant.client_id, grant.display_name);
    return provider && isConnected(grant) ? [provider] : [];
  }));
  const digest = digestPreferenceError ? null : digestPreference?.[0] ?? null;

  return <DomainMessages scope="aiIntegrations">
    <div className="mx-auto w-full max-w-4xl space-y-5 pb-8 sm:space-y-6">
      <PageHeader title={t("title")} description={t("description")} />

      {isAdmin ? <Panel className="px-3 py-2 shadow-none sm:px-4">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <h2 className="text-sm font-semibold text-[var(--ui-text)]">{t("tenantAccess")}</h2>
            <p className="text-xs text-[var(--ui-text-secondary)]">{t(enabled ? "enabled" : "disabled")}</p>
          </div>
          <AiIntegrationEnableForm enabled={enabled} />
        </div>
        {canManageActions ? <div className="mt-4 flex flex-wrap items-start justify-between gap-3 border-t border-[var(--ui-border-subtle)] pt-4">
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-semibold text-[var(--ui-text)]">{t("actionsTitle")}</h3>
            <p className="mt-1 text-sm leading-5 text-[var(--ui-text-secondary)]">{t("actionsDescription")}</p>
          </div>
          <AiIntegrationWriteForm enabled={settings?.[0]?.write_enabled === true} />
        </div> : null}
        {settingsError ? <p role="status" className="mt-4 text-sm text-[var(--ui-danger-text)]">{t("error")}</p> : null}
      </Panel> : null}

      {config && enabled && pilotAccess ? <ClientSetup
        resource={config.resource}
        connected={connectedProviders}
        canRequestActions={Boolean(canManageActions && settings?.[0]?.write_enabled)}
      /> : (
        <p role="status" className="rounded-[var(--ui-radius-panel)] bg-[var(--ui-surface-subtle)] px-4 py-3 text-sm text-[var(--ui-text-secondary)]">
          {settingsError || pilotAccess === null ? t("connectionUnavailable")
            : !enabled ? t("unavailable")
              : !config ? t("endpointUnavailable") : t("pilotUnavailable")}
        </p>
      )}

      <section aria-labelledby="ai-grants-title" className="space-y-2.5">
        <h2 id="ai-grants-title" className="text-base font-semibold text-[var(--ui-text)]">{t("yourConnections")}</h2>
        {grantsError ? (
          <p role="status" className="text-sm text-[var(--ui-danger-text)]">{t("grantsUnavailable")}</p>
        ) : visibleGrants.length === 0 ? (
          <div className="flex items-start gap-2.5 rounded-[var(--ui-radius-panel)] bg-[var(--ui-surface-subtle)] px-3 py-2.5 sm:px-4">
            <PlugZap className="mt-0.5 size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
            <p className="text-sm leading-5 text-[var(--ui-text-secondary)]">{t("noConnections")}</p>
          </div>
        ) : (
          <Panel className="overflow-hidden shadow-none">
            <ul className="divide-y divide-[var(--ui-border-subtle)]">
              {visibleGrants.map((grant) => {
                const active = isConnected(grant);
                const status = active ? "connectionActive" : canConnect ? "connectionExpired" : "connectionInactive";
                const activity = grant.last_used_at ? format.dateTime(new Date(grant.last_used_at), {
                  dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Kyiv",
                }) : null;
                return (
                  <li key={grant.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2.5 px-3 py-2 sm:px-4">
                    <span className="col-start-1 row-start-1 grid size-8 place-items-center rounded-[var(--ui-radius-control)] bg-[var(--ui-surface-muted)] text-[var(--ui-text)]">
                      <IntegrationClientIcon provider={integrationClientProvider(grant.client_id, grant.display_name)} className="size-[18px]" />
                    </span>
                    <div className="contents sm:col-start-2 sm:row-start-1 sm:block sm:min-w-0">
                      <div className="col-start-2 row-start-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        <p className="text-sm font-medium text-[var(--ui-text)] [overflow-wrap:anywhere]">{grant.display_name || grant.client_id}</p>
                        <span className={`rounded-md px-1.5 py-0.5 text-xs ${active
                          ? "bg-[var(--ui-success-surface)] text-[var(--ui-success-text)]"
                          : "bg-[var(--ui-surface-muted)] text-[var(--ui-text-secondary)]"}`}>
                          {t(status)}
                        </span>
                      </div>
                      <p className="col-span-2 col-start-2 row-start-2 mt-0.5 text-xs leading-4 text-[var(--ui-text-secondary)]">
                        <span>{grant.execution_consent ? t("grantReadWrite") : t("grantReadOnly")}</span>
                        {!grant.execution_consent && grant.scopes.includes(MCP_WRITE_SCOPE) ? <span> · {t("grantReconnectForWrite")}</span> : null}
                        {sensitiveScopeOptions.filter(({ scope }) => grant.scopes.includes(scope)
                          && (grant.execution_consent || scope !== MCP_FINANCE_WRITE_SCOPE)).map(({ scope, label }) =>
                          <span key={scope}> · {t(label)}</span>)}
                        <span aria-hidden="true"> · </span>
                        <span>{activity ? t.rich("lastActivity", {
                          time: activity,
                          date: (chunks) => <time dateTime={grant.last_used_at}>{chunks}</time>,
                        }) : t("noActivity")}</span>
                      </p>
                    </div>
                    <div className="col-start-3 row-start-1">
                      <AiIntegrationRevokeForm grantId={grant.id} />
                    </div>
                  </li>
                );
              })}
            </ul>
          </Panel>
        )}
      </section>

      {digest?.enabled ? <Panel className="p-4 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="max-w-xl">
            <h2 className="text-sm font-semibold text-[var(--ui-text)]">{t("digestTitle")}</h2>
            <p className="mt-1 text-sm leading-5 text-[var(--ui-text-secondary)]">{t("digestPaused")}</p>
          </div>
          <DailyDigestControls enabled={digest.enabled} grantId={digest.grant_id} grants={[]} />
        </div>
      </Panel> : null}
    </div>
  </DomainMessages>;
}
