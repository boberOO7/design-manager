import { ChevronDown } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { focusVisibleClassName } from "@/components/ui/form-field";
import { Panel } from "@/components/ui/panel";
import { CopySetupValue } from "./ai-integration-controls";
import { CodingClientSetup } from "./coding-client-setup";
import { IntegrationClientIcon } from "./integration-client";
import styles from "./client-setup.module.css";

const providers = [
  { name: "codex", hint: "codexPlatform" },
  { name: "claudeCode", hint: "claudeCodePlatform" },
  { name: "claude", hint: "claudePlatform", steps: ["claudeAdd", "claudeSignIn", "claudeCheck"], note: "claudeWorkspaceNote" },
  { name: "chatgpt", hint: "chatgptPlatform", steps: ["chatgptAdd", "chatgptSignIn", "chatgptCheck"], note: "chatgptWorkspaceNote" },
] as const;

export async function ClientSetup({ resource, connected, canRequestActions }: {
  resource: string;
  connected: ReadonlySet<(typeof providers)[number]["name"]>;
  canRequestActions: boolean;
}) {
  const t = await getTranslations("AiIntegrations");
  const prompt = t("examplePrompt");
  const emphasis = { strong: (chunks: React.ReactNode) => <strong className="font-semibold text-[var(--ui-text)]">{chunks}</strong> };

  return (
    <section aria-labelledby="ai-connect-title" className="space-y-2.5">
      <h2 id="ai-connect-title" className="text-base font-semibold text-[var(--ui-text)]">{t("setupTitle")}</h2>
      <Panel className="divide-y divide-[var(--ui-border-subtle)] shadow-none">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-3 py-2 sm:px-4">
          <div className="min-w-0 space-y-0.5">
            <p className="text-xs font-medium text-[var(--ui-text-secondary)]">{t("endpoint")}</p>
            <code className="block break-all text-xs leading-5 text-[var(--ui-text)]" dir="ltr">{resource}</code>
          </div>
          <CopySetupValue value={resource} label="copyEndpoint" />
        </div>

        {providers.map((provider) => {
          const { name, hint } = provider;
          return (
            <details key={name} className={`group ${styles.client}`}>
              <summary className={`flex min-h-12 cursor-pointer list-none items-center gap-2.5 px-3 py-2 transition-colors duration-200 hover:bg-[var(--ui-surface-subtle)] motion-reduce:transition-none sm:px-4 [&::-webkit-details-marker]:hidden ${focusVisibleClassName}`}>
                <span className="grid size-8 shrink-0 place-items-center rounded-[var(--ui-radius-control)] bg-[var(--ui-surface-muted)] text-[var(--ui-text)]">
                  <IntegrationClientIcon provider={name} className="size-[18px]" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold leading-5 text-[var(--ui-text)]">{t(name)}</span>
                  <span className="block text-xs leading-4 text-[var(--ui-text-secondary)]">{t(hint)}</span>
                </span>
                {connected.has(name) ? (
                  <span className="rounded-md bg-[var(--ui-success-surface)] px-1.5 py-0.5 text-xs font-medium text-[var(--ui-success-text)]">{t("connectedProvider")}</span>
                ) : null}
                <ChevronDown className="size-4 shrink-0 text-[var(--ui-text-secondary)] transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
              </summary>
              <div className="space-y-2 px-3 pb-3 pt-1 sm:ps-[3.625rem] sm:pe-4">
                {"steps" in provider ? (
                  <>
                    <ol className="list-decimal space-y-1 ps-5 text-sm leading-5 text-[var(--ui-text-secondary)] marker:font-semibold">
                      {provider.steps.map((step) => <li key={step} className="ps-0.5">{t.rich(step, emphasis)}</li>)}
                    </ol>
                    <p className="text-xs leading-5 text-[var(--ui-text-secondary)]">{t(provider.note)}</p>
                  </>
                ) : <CodingClientSetup client={provider.name} resource={resource} canRequestActions={canRequestActions} />}
                {name === "chatgpt" && canRequestActions ? (
                  <p className="text-xs leading-5 text-[var(--ui-text-secondary)]">{t("chatgptWriteSetup")}</p>
                ) : null}
              </div>
            </details>
          );
        })}

        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-3 py-2 sm:px-4">
          <div className="min-w-0 space-y-0.5">
            <p className="text-xs font-medium text-[var(--ui-text-secondary)]">{t("exampleTitle")}</p>
            <p className="text-sm leading-5 text-[var(--ui-text)]">{prompt}</p>
          </div>
          <CopySetupValue value={prompt} label="copyPrompt" />
        </div>
      </Panel>
      <p className="text-xs leading-5 text-[var(--ui-text-secondary)]">
        {t("connectionNote")} {t(canRequestActions ? "writeAccess" : "actionsUnavailable")}
      </p>
    </section>
  );
}
