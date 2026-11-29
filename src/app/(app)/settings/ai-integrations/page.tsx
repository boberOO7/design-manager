import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { Check, CircleOff, PlugZap, ShieldCheck } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { Panel } from "@/components/ui/panel";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { createClient } from "@/lib/supabase/server";
import { areLocalAiActionsEnabled, getAiIntegrationConfig } from "@/lib/studioflow-ai/config";
import { pilotAllows } from "@/lib/studioflow-ai/oauth/native-session";
import { DomainMessages } from "@/i18n/domain-messages";
import { AiIntegrationEnableForm, AiIntegrationRevokeForm, AiIntegrationWriteForm } from "./ai-integration-controls";
import { DailyDigestControls } from "./daily-digest-controls";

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
  const isAdmin = access.membership.system_role === "admin";
  const enabled = !settingsError && settings?.[0]?.enabled === true;
  const canManageActions = enabled && areLocalAiActionsEnabled();
  const canConnect = config && enabled && await pilotAllows(config, {
    userId: access.membership.authenticatedUserId,
    studioId: access.membership.studio_id,
  }).catch(() => false);
  const visibleGrants = grantsError ? [] : grants ?? [];
  const digestGrants = visibleGrants.filter((grant) => grant.scopes.includes("studioflow:read"));
  const digest = digestPreferenceError ? null : digestPreference?.[0] ?? null;

  return <DomainMessages scope="aiIntegrations">
    <div className="mx-auto w-full max-w-4xl space-y-7 pb-8 sm:space-y-8">
      <PageHeader title={t("title")} description={t("description")} />

      {isAdmin ? <Panel className="p-4 sm:p-6">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface-subtle)] text-[var(--ui-text-secondary)]" aria-hidden="true">
            {enabled ? <Check className="size-4" /> : <CircleOff className="size-4" />}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold text-[var(--ui-text)]">{t("tenantAccess")}</h2>
            <p className="mt-1 text-sm leading-5 text-[var(--ui-text-secondary)]">{enabled ? t("enabled") : t("disabled")}</p>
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

      {enabled || digest?.enabled ? <Panel className="p-4 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="max-w-xl">
            <h2 className="text-sm font-semibold text-[var(--ui-text)]">{t("digestTitle")}</h2>
            <p className="mt-1 text-sm leading-5 text-[var(--ui-text-secondary)]">{t("digestDescription")}</p>
          </div>
          {digest ? <DailyDigestControls enabled={digest.enabled} grantId={digest.grant_id} grants={digestGrants.map((grant) => ({ id: grant.id, displayName: grant.display_name, clientId: grant.client_id }))} /> : null}
        </div>
        {!digest ? <p role="status" className="mt-3 text-sm text-[var(--ui-text-secondary)]">{digestPreferenceError ? t("digestUnavailable") : digestGrants.length === 0 ? t("digestNeedsConnection") : t("digestUnavailable")}</p> : null}
      </Panel> : null}

      {!canConnect ? <p role="status" className="rounded-[var(--ui-radius-panel)] bg-[var(--ui-surface-subtle)] px-4 py-3 text-sm text-[var(--ui-text-secondary)]">
        {!config ? t("endpointUnavailable") : t("unavailable")}
      </p> : <section aria-labelledby="ai-connect-title" className="space-y-4">
        <div>
          <h2 id="ai-connect-title" className="text-base font-semibold text-[var(--ui-text)]">{t("setupTitle")}</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-[var(--ui-text-secondary)]">{t("setupDescription")}</p>
        </div>
        <Panel className="overflow-hidden divide-y divide-[var(--ui-border-subtle)] shadow-none">
          {(["claude", "chatgpt", "codex"] as const).map((provider) => <div key={provider} className="grid gap-2 px-4 py-4 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-5 sm:px-5">
            <h3 className="text-sm font-medium text-[var(--ui-text)]">{t(provider)}</h3>
            <div className="min-w-0">
              <p className="text-sm leading-5 text-[var(--ui-text-secondary)]">{t("clientInstruction", { provider: t(provider) })}</p>
              <code className="mt-2 block min-w-0 overflow-x-auto rounded-md bg-[var(--ui-surface-muted)] px-3 py-2 text-xs text-[var(--ui-text)]" dir="ltr">{config?.resource}</code>
            </div>
          </div>)}
        </Panel>
        <p className="flex items-start gap-2 text-xs leading-5 text-[var(--ui-text-muted)]">
          <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{t("connectionNote")}</span>
        </p>
      </section>}

      <section aria-labelledby="ai-grants-title" className="space-y-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="ai-grants-title" className="text-base font-semibold text-[var(--ui-text)]">{t("activeConnections")}</h2>
          <span className="text-xs tabular-nums text-[var(--ui-text-muted)]">{visibleGrants.length}</span>
        </div>
        {visibleGrants.length === 0 ? <div className="flex items-start gap-3 rounded-[var(--ui-radius-panel)] bg-[var(--ui-surface-subtle)] p-4">
          <PlugZap className="mt-0.5 size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
          <p className="text-sm leading-5 text-[var(--ui-text-secondary)]">{t("noConnections")}</p>
        </div> : <Panel className="divide-y divide-[var(--ui-border-subtle)] overflow-hidden shadow-none">
          {visibleGrants.map((grant) => <div key={grant.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
            <div className="min-w-0">
              <p className="text-sm font-medium text-[var(--ui-text)]">{grant.display_name || grant.client_id}</p>
              <p className="mt-1 text-xs text-[var(--ui-text-muted)]">
                {grant.scopes.includes("studioflow:write") ? t("grantReadWrite") : t("grantReadOnly")}
              </p>
            </div>
            <AiIntegrationRevokeForm grantId={grant.id} />
          </div>)}
        </Panel>}
        {grantsError ? <p role="status" className="text-sm text-[var(--ui-danger-text)]">{t("grantsUnavailable")}</p> : null}
      </section>
    </div>
  </DomainMessages>;
}
