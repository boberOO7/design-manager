"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { revokeAiIntegrationGrant } from "./actions";

type ActionState = { status: "idle" | "revoked" | "error" | "forbidden" | "invalid" };
const initialState: ActionState = { status: "idle" };

export function CopySetupValue({ value, label, revealOnError = false }: {
  value: string;
  label: "copyEndpoint" | "copyConfig" | "copyPrompt" | "copySetupPrompt" | "copyWriteLogin";
  revealOnError?: boolean;
}) {
  const t = useTranslations("AiIntegrations");
  const [status, setStatus] = useState<"idle" | "copied" | "error">("idle");
  const primary = label === "copySetupPrompt";
  const copyLabel = primary || label === "copyConfig" || label === "copyWriteLogin" ? label : "copyShort";

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("copied");
    } catch {
      setStatus("error");
    }
  }

  return <>
    <Button type="button" variant={primary ? "default" : "outline"} size="compact" className="min-w-[6rem] justify-self-end text-xs"
      aria-label={t(label)} onClick={copy}>
      {status === "copied" ? <Check className="size-3.5" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
      {t(status === "copied" ? "copied" : copyLabel)}
    </Button>
    <span role="status" className={status === "error" ? "col-span-full w-full text-xs text-[var(--ui-text-secondary)]" : "sr-only"}>
      {status === "copied" ? t("copied") : status === "error" ? t("copyFailed") : null}
    </span>
    {status === "error" && revealOnError ? (
      <pre className="w-full whitespace-pre-wrap break-all rounded-md bg-[var(--ui-surface-muted)] p-2 text-xs text-[var(--ui-text)]" dir="ltr">{value}</pre>
    ) : null}
  </>;
}

export function AiIntegrationRevokeForm({ grantId }: { grantId: string }) {
  const t = useTranslations("AiIntegrations");
  const [state, action, pending] = useActionState(revokeAiIntegrationGrant, initialState);
  return <div className="shrink-0 text-right">
    <form action={action}>
      <input type="hidden" name="grantId" value={grantId} />
      <Button type="submit" variant="outline" size="compact" disabled={pending}>
        {pending ? t("saving") : t("revoke")}
      </Button>
    </form>
    {state.status !== "idle" ? (
      <p role="status" className="mt-2 text-xs text-[var(--ui-text-secondary)]">
        {t(state.status === "revoked" ? "grantRevoked" : "grantRevokeFailed")}
      </p>
    ) : null}
  </div>;
}
