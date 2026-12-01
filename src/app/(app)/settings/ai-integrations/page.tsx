import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { PlugZap } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { Panel } from "@/components/ui/panel";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { createClient } from "@/lib/supabase/server";
import { areAiActionsEnabled, getAiIntegrationConfig } from "@/lib/studioflow-ai/config";
import { canAdminConnect } from "@/lib/studioflow-ai/oauth/native-session";
import { DomainMessages } from "@/i18n/domain-messages";
import { ConnectionList } from "./connection-list";
import { DailyDigestControls } from "./daily-digest-controls";
import { ClientSetup } from "./client-setup";
import { integrationClientProvider } from "./integration-client";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("AiIntegrations");
  return { title: t("title") };
}

export default async function AiIntegrationsPage() {
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") redirect("/dashboard");
  const t = await getTranslations("AiIntegrations");
  const config = getAiIntegrationConfig();
  const client = await createClient();
  const [{ data: settings, error: settingsError }, { data: grants, error: grantsError }, { data: digestPreference, error: digestPreferenceError }] = await Promise.all([
    client.rpc("ai_integration_get_settings"),
    client.rpc("ai_integration_list_grants"),
    client.rpc("ai_integration_get_digest_preference"),
  ]);
  const enabled = !settingsError && settings?.[0]?.enabled === true;
  const canRequestActions = areAiActionsEnabled() && settings?.[0]?.write_enabled === true;
  const isAdmin = access.membership.system_role === "admin";
  const adminAccess = config && enabled && isAdmin ? await canAdminConnect(config, {
    userId: access.membership.authenticatedUserId,
    studioId: access.membership.studio_id,
  }).catch(() => null) : false;
  const canConnect = Boolean(config && enabled && adminAccess);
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

      {config && enabled && adminAccess ? <ClientSetup
        resource={config.resource}
        connected={connectedProviders}
        canRequestActions={canRequestActions}
      /> : (
        <p role="status" className="rounded-[var(--ui-radius-panel)] bg-[var(--ui-surface-subtle)] px-4 py-3 text-sm text-[var(--ui-text-secondary)]">
          {settingsError || adminAccess === null ? t("connectionUnavailable")
            : !isAdmin ? t("administratorRequired")
              : !enabled ? t("unavailable") : t("endpointUnavailable")}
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
          <ConnectionList grants={visibleGrants} canConnect={canConnect} isConnected={isConnected} />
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
