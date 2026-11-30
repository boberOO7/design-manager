"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { revokeAiIntegrationGrant, setAiIntegrationsEnabled, setAiIntegrationWriteEnabled } from "./actions";

type ActionState = { status: "idle" | "saved" | "revoked" | "error" | "forbidden" | "invalid" };
const initialState: ActionState = { status: "idle" };

export function CopySetupValue({ value, config }: { value: string; config: boolean }) {
  const t = useTranslations("AiIntegrations");
  const [status, setStatus] = useState<"idle" | "copied" | "error">("idle");
  const label = t(config ? "copyConfig" : "copyEndpoint");

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("copied");
    } catch {
      setStatus("error");
    }
  }

  return <div className="flex flex-wrap items-center gap-x-2">
    <Button type="button" variant="outline" size="compact" onClick={copy}>
      {status === "copied" ? <Check className="size-3.5" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
      {label}
    </Button>
    <span role="status" className="text-xs text-[var(--ui-text-secondary)]">
      {status === "copied" ? t("copied") : status === "error" ? t("copyFailed") : null}
    </span>
  </div>;
}

function Status({ status }: ActionState) {
  const t = useTranslations("AiIntegrations");
  if (status === "idle") return null;
  const message = status === "saved" ? t("saved")
    : status === "revoked" ? t("grantRevoked")
      : status === "forbidden" ? t("forbidden")
        : status === "invalid" ? t("error")
          : t("error");
  return <p role="status" className="mt-3 text-sm text-[var(--ui-text-secondary)]">{message}</p>;
}

export function AiIntegrationEnableForm({ enabled }: { enabled: boolean }) {
  const t = useTranslations("AiIntegrations");
  const [state, action, pending] = useActionState(setAiIntegrationsEnabled, initialState);
  return <div className="shrink-0">
    <form action={action}>
      <input type="hidden" name="enabled" value={enabled ? "false" : "true"} />
      <Button type="submit" variant={enabled ? "outline" : "default"} size="sm" disabled={pending}>
        {pending ? t("saving") : enabled ? t("disable") : t("enable")}
      </Button>
    </form>
    <Status status={state.status} />
  </div>;
}

export function AiIntegrationRevokeForm({ grantId }: { grantId: string }) {
  const t = useTranslations("AiIntegrations");
  const [state, action, pending] = useActionState(revokeAiIntegrationGrant, initialState);
  return <div className="shrink-0 text-right">
    <form action={action}>
      <input type="hidden" name="grantId" value={grantId} />
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        {pending ? t("saving") : t("revoke")}
      </Button>
    </form>
    <Status status={state.status} />
  </div>;
}

export function AiIntegrationWriteForm({ enabled }: { enabled: boolean }) {
  const t = useTranslations("AiIntegrations");
  const [state, action, pending] = useActionState(setAiIntegrationWriteEnabled, initialState);
  return <div className="shrink-0">
    <form action={action}>
      <input type="hidden" name="enabled" value={enabled ? "false" : "true"} />
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        {pending ? t("saving") : enabled ? t("disableActions") : t("enableActions")}
      </Button>
    </form>
    <Status status={state.status} />
  </div>;
}
