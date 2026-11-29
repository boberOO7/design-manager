"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { revokeAiIntegrationGrant, setAiIntegrationsEnabled, setAiIntegrationWriteEnabled } from "./actions";

type ActionState = { status: "idle" | "saved" | "revoked" | "error" | "forbidden" | "invalid" };
const initialState: ActionState = { status: "idle" };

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
