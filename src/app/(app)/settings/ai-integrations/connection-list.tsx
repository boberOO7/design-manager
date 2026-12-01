import { ChevronDown } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { focusVisibleClassName } from "@/components/ui/form-field";
import { Panel } from "@/components/ui/panel";
import { MCP_FINANCE_WRITE_SCOPE, MCP_WRITE_SCOPE, sensitiveScopeOptions } from "@/lib/studioflow-ai/scopes";
import type { Database } from "@/types/database.types";
import { AiIntegrationRevokeForm } from "./ai-integration-controls";
import { IntegrationClientIcon, integrationClientProvider } from "./integration-client";

type Grant = Database["public"]["Functions"]["ai_integration_list_grants"]["Returns"][number];

export async function ConnectionList({ grants, canConnect, isConnected }: {
  grants: Grant[];
  canConnect: boolean;
  isConnected: (grant: Grant) => boolean;
}) {
  const [t, format] = await Promise.all([getTranslations("AiIntegrations"), getFormatter()]);
  const clients = new Map<string, [Grant, ...Grant[]]>();
  for (const grant of grants) {
    const group = clients.get(grant.client_id);
    if (group) group.push(grant);
    else clients.set(grant.client_id, [grant]);
  }

  const dateTime = (value: string) => format.dateTime(new Date(value), {
    dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Kyiv",
  });
  const status = (active: boolean) => (
    <span className={`rounded-md px-1.5 py-0.5 text-xs ${active
      ? "bg-[var(--ui-success-surface)] text-[var(--ui-success-text)]"
      : "bg-[var(--ui-surface-muted)] text-[var(--ui-text-secondary)]"}`}>
      {t(active ? "connectionActive" : canConnect ? "connectionExpired" : "connectionInactive")}
    </span>
  );
  const clientIcon = (grant: Grant) => (
    <span className="grid size-8 shrink-0 place-items-center rounded-[var(--ui-radius-control)] bg-[var(--ui-surface-muted)] text-[var(--ui-text)]">
      <IntegrationClientIcon provider={integrationClientProvider(grant.client_id, grant.display_name)} className="size-[18px]" />
    </span>
  );
  const grantDetails = (grant: Grant, grouped: boolean) => (
    <p className="text-xs leading-4 text-[var(--ui-text-secondary)]">
      <span>{t(grant.execution_consent ? "grantReadWrite" : "grantReadOnly")}</span>
      {!grant.execution_consent && grant.scopes.includes(MCP_WRITE_SCOPE) ? <span> · {t("grantReconnectForWrite")}</span> : null}
      {sensitiveScopeOptions.filter(({ scope }) => grant.scopes.includes(scope)
        && (grant.execution_consent || scope !== MCP_FINANCE_WRITE_SCOPE)).map(({ scope, label }) =>
        <span key={scope}> · {t(label)}</span>)}
      {grouped ? <>
        <span aria-hidden="true"> · </span>
        {t.rich("grantConnectedAt", {
          time: dateTime(grant.created_at),
          date: (chunks) => <time dateTime={grant.created_at}>{chunks}</time>,
        })}
      </> : null}
      <span aria-hidden="true"> · </span>
      {grant.last_used_at ? t.rich("lastActivity", {
        time: dateTime(grant.last_used_at),
        date: (chunks) => <time dateTime={grant.last_used_at}>{chunks}</time>,
      }) : t("noActivity")}
    </p>
  );

  return <Panel className="overflow-hidden shadow-none">
    <ul className="divide-y divide-[var(--ui-border-subtle)]">
      {[...clients].map(([clientId, group]) => {
        const [grant] = group;
        const name = grant.display_name || clientId;

        return <li key={clientId}>
          {group.length === 1 ? (
            <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2.5 px-3 py-2 sm:px-4">
              {clientIcon(grant)}
              <div className="contents sm:col-start-2 sm:row-start-1 sm:block sm:min-w-0">
                <div className="col-start-2 row-start-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-sm font-medium text-[var(--ui-text)] [overflow-wrap:anywhere]">{name}</span>
                  {status(isConnected(grant))}
                </div>
                <div className="col-span-2 col-start-2 row-start-2 mt-0.5">{grantDetails(grant, false)}</div>
              </div>
              <div className="col-start-3 row-start-1"><AiIntegrationRevokeForm grantId={grant.id} /></div>
            </div>
          ) : (
            <details className="group">
              <summary className={`flex min-h-12 cursor-pointer list-none items-center gap-2.5 px-3 py-2 transition-colors duration-200 hover:bg-[var(--ui-surface-subtle)] motion-reduce:transition-none focus-visible:ring-inset focus-visible:ring-offset-0 sm:px-4 [&::-webkit-details-marker]:hidden ${focusVisibleClassName}`}>
                {clientIcon(grant)}
                <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-sm font-medium text-[var(--ui-text)] [overflow-wrap:anywhere]">{name}</span>
                  <span className="text-xs text-[var(--ui-text-secondary)]">{t("connectionCount", { count: group.length })}</span>
                </span>
                {status(group.some(isConnected))}
                <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-[var(--ui-text-secondary)] transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" />
              </summary>
              <ul className="divide-y divide-[var(--ui-border-subtle)] border-t border-[var(--ui-border-subtle)]">
                {group.map((connection) => (
                  <li key={connection.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2.5 py-2 pe-3 ps-6 sm:pe-4 sm:ps-[3.625rem]">
                    <div className="space-y-1">
                      {status(isConnected(connection))}
                      {grantDetails(connection, true)}
                    </div>
                    <AiIntegrationRevokeForm grantId={connection.id} />
                  </li>
                ))}
              </ul>
            </details>
          )}
        </li>;
      })}
    </ul>
  </Panel>;
}
