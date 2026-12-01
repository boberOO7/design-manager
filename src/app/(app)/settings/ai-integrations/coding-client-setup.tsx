import { ChevronDown } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { focusVisibleClassName } from "@/components/ui/form-field";
import { MCP_READ_SCOPE, MCP_WRITE_SCOPE } from "@/lib/studioflow-ai/scopes";
import { CopySetupValue } from "./ai-integration-controls";

export async function CodingClientSetup({ client, resource, canRequestActions }: {
  client: "codex" | "claudeCode";
  resource: string;
  canRequestActions: boolean;
}) {
  const t = await getTranslations("AiIntegrations");
  const codex = client === "codex";
  const cli = codex ? "codex" : "claude";
  const add = codex
    ? `codex mcp add studioflow --url ${JSON.stringify(resource)}`
    : `claude mcp add --transport http --scope user studioflow ${JSON.stringify(resource)}`;
  const login = `${cli} mcp login studioflow`;
  const writeLogin = `${login} --scopes ${MCP_READ_SCOPE},${MCP_WRITE_SCOPE}`;
  const config = codex
    ? `[mcp_servers.studioflow]\nurl = ${JSON.stringify(resource)}`
    : JSON.stringify({ mcpServers: { studioflow: { type: "http", url: resource } } }, null, 2);
  const prompt = t("codingClientSetupPrompt", { client: t(client), resource, add, login, get: `${cli} mcp get studioflow` });
  const emphasis = { strong: (chunks: React.ReactNode) => <strong className="font-semibold text-[var(--ui-text)]">{chunks}</strong> };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <CopySetupValue value={prompt} label="copySetupPrompt" revealOnError />
        <p className="min-w-40 flex-1 text-sm leading-5 text-[var(--ui-text-secondary)]">
          {t("codingClientPromptHint", { client: t(client) })}
        </p>
      </div>
      {codex && canRequestActions ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <CopySetupValue value={writeLogin} label="copyWriteLogin" revealOnError />
          <p className="min-w-40 flex-1 text-xs leading-5 text-[var(--ui-text-secondary)]">{t("codexWriteSetup")}</p>
        </div>
      ) : null}
      <details className="group/manual border-t border-[var(--ui-border-subtle)] pt-1">
        <summary className={`flex min-h-9 cursor-pointer list-none items-center gap-1.5 rounded-md text-xs font-medium text-[var(--ui-text-secondary)] [&::-webkit-details-marker]:hidden ${focusVisibleClassName}`}>
          <ChevronDown className="size-3.5 transition-transform duration-200 group-open/manual:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
          {t("manualClientSetup")}
        </summary>
        <div className="space-y-2 pb-1 text-xs leading-5 text-[var(--ui-text-secondary)]">
          {codex ? <p>{t.rich("codexAdd", emphasis)} {t.rich("codexSignIn", emphasis)}</p> : null}
          <p>{t("manualClientCliHint")}</p>
          <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-md bg-[var(--ui-surface-muted)] px-3 py-2 text-[var(--ui-text)]" dir="ltr"><code>{add}{"\n"}{login}</code></pre>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="min-w-40 flex-1">{t.rich(codex ? "codexAlternative" : "claudeCodeAlternative", emphasis)}</p>
            <CopySetupValue value={config} label="copyConfig" revealOnError />
          </div>
        </div>
      </details>
    </div>
  );
}
