import { Asterisk, ChevronDown, MessageCircle, Terminal } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { focusVisibleClassName } from "@/components/ui/form-field";
import { Panel } from "@/components/ui/panel";
import { CopySetupValue } from "./ai-integration-controls";

const providers = [
  { name: "codex", icon: Terminal, hint: "codexPlatform", steps: ["codexAdd", "codexSignIn", "codexCheck"] },
  { name: "claude", icon: Asterisk, hint: "claudePlatform", steps: ["claudeAdd", "claudeSignIn", "claudeCheck"] },
  { name: "chatgpt", icon: MessageCircle, hint: "chatgptPlatform", steps: ["chatgptAdd", "chatgptSignIn", "chatgptCheck"] },
] as const;

export async function ClientSetup({ resource }: { resource: string }) {
  const t = await getTranslations("AiIntegrations");
  const codexConfig = `[mcp_servers.studioflow]\nurl = ${JSON.stringify(resource)}`;
  return (
    <section aria-labelledby="ai-connect-title" className="space-y-3">
      <h2 id="ai-connect-title" className="text-base font-semibold text-[var(--ui-text)]">{t("setupTitle")}</h2>
      <Panel className="divide-y divide-[var(--ui-border-subtle)] shadow-none">
        {providers.map(({ name, icon: Icon, hint, steps }) => (
          <details key={name} className="group">
            <summary className={`flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-[var(--ui-radius-panel)] px-3 py-2 transition-colors duration-200 hover:bg-[var(--ui-surface-subtle)] motion-reduce:transition-none sm:px-4 [&::-webkit-details-marker]:hidden ${focusVisibleClassName}`}>
              <span className="grid size-8 shrink-0 place-items-center rounded-md bg-[var(--ui-surface-muted)] text-[var(--ui-text-secondary)]">
                <Icon className="size-4" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-[var(--ui-text)]">{t(name)}</span>
                <span className="block text-xs text-[var(--ui-text-secondary)]">{t(hint)}</span>
              </span>
              <ChevronDown className="size-4 shrink-0 text-[var(--ui-text-secondary)] transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
            </summary>
            <div className="space-y-3 px-3 pb-4 pt-1 sm:ps-15 sm:pe-4">
              <ol className="list-decimal space-y-1 ps-5 text-sm leading-5 text-[var(--ui-text-secondary)]">
                {steps.map((step) => <li key={step}>{t(step)}</li>)}
              </ol>
              <div className="space-y-2 rounded-[var(--ui-radius-control)] border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-subtle)] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-medium text-[var(--ui-text-secondary)]">{t(name === "codex" ? "codexConfig" : "endpoint")}</p>
                  <CopySetupValue value={name === "codex" ? codexConfig : resource} config={name === "codex"} />
                </div>
                <pre className="whitespace-pre-wrap break-all text-xs leading-5 text-[var(--ui-text)]" dir="ltr"><code>{name === "codex" ? codexConfig : resource}</code></pre>
                {name === "codex" ? <CopySetupValue value={resource} config={false} /> : null}
              </div>
            </div>
          </details>
        ))}
      </Panel>
      <p className="text-xs leading-5 text-[var(--ui-text-secondary)]">{t("connectionNote")}</p>
    </section>
  );
}
