"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { setDailyDigestPreference } from "./digest-actions";

type ActionState = { status: "idle" | "saved" | "cancelled" | "error" | "forbidden" | "invalid" };
type ReadGrant = { id: string; displayName: string; clientId: string };
const initialState: ActionState = { status: "idle" };

export function DailyDigestControls({
  enabled,
  grantId,
  grants,
}: {
  enabled: boolean;
  grantId: string | null;
  grants: ReadGrant[];
}) {
  const t = useTranslations("AiIntegrations");
  const [state, action, pending] = useActionState(setDailyDigestPreference, initialState);
  const statusMessage = state.status === "saved" ? t("digestSaved")
    : state.status === "cancelled" ? t("digestCancelled")
      : state.status === "forbidden" ? t("forbidden")
        : state.status === "error" || state.status === "invalid" ? t("error") : null;

  return <div>
    <form action={action} className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="enabled" value={enabled ? "false" : "true"} />
      {enabled ? <input type="hidden" name="grantId" value={grantId ?? ""} /> : grants.length > 0 ? <label className="grid min-w-48 gap-1.5 text-xs font-medium text-[var(--ui-text-secondary)]">
        {t("digestClient")}
        <select name="grantId" required defaultValue={grants[0]?.id} className="h-9 rounded-md border border-[var(--ui-border)] bg-[var(--ui-surface)] px-2 text-sm text-[var(--ui-text)]">
          {grants.map((grant) => <option key={grant.id} value={grant.id}>{grant.displayName || grant.clientId}</option>)}
        </select>
      </label> : null}
      <Button type="submit" variant={enabled ? "outline" : "default"} size="sm" disabled={pending || (!enabled && grants.length === 0)}>
        {pending ? t("saving") : enabled ? t("digestDisable") : t("digestEnable")}
      </Button>
    </form>
    {statusMessage ? <p role="status" className="mt-3 text-sm text-[var(--ui-text-secondary)]">{statusMessage}</p> : null}
  </div>;
}
