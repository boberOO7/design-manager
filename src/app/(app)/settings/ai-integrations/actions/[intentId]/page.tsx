import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { createClient } from "@/lib/supabase/server";
import { storedActionSchema } from "@/lib/studioflow-ai/action-inputs";
import { describeStoredAction } from "@/lib/studioflow-ai/action-preview";
import { areAiActionsEnabled, getAiIntegrationConfig } from "@/lib/studioflow-ai/config";
import { getDomainAction } from "@/lib/studioflow-ai/domain-catalog";
import { storedDomainActionSchema } from "@/lib/studioflow-ai/domain-tools";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

const settingsPath = "/settings/ai-integrations";
const intentStatus = z.enum(["pending", "claimed", "declined", "completed", "failed", "uncertain", "expired"]);

export default async function AiActionReceiptPage({ params }: { params: Promise<{ intentId: string }> }) {
  const t = await getTranslations("AiIntegrationActions");
  const intentId = z.uuid().safeParse((await params).intentId);
  const config = getAiIntegrationConfig();
  const access = await resolveActiveStudioMembership();
  const enabled = areAiActionsEnabled();
  const lookup = config && enabled && access.status === "ACTIVE_STUDIO" && intentId.success
    ? await (await createClient()).rpc("ai_integration_get_action_intent", { p_id: intentId.data }) : null;
  const row = lookup?.error ? null : lookup?.data?.[0];
  const status = intentStatus.safeParse(row?.status).data;
  const storedDomain = storedDomainActionSchema.safeParse(row?.payload).data;
  const action = storedActionSchema.safeParse(row?.payload).data
    ?? (storedDomain && getDomainAction(storedDomain) ? storedDomain : undefined);
  const legacy = action && !("kind" in action) ? action : undefined;
  const preview = action ? await describeStoredAction(action) : null;
  const target = legacy?.operation === "create_task" ? `/projects/${legacy.request.projectId}`
    : legacy?.operation === "create_calendar_event" ? "/calendar"
      : legacy && `/projects/${legacy.projectId}?task=${legacy.request.taskId}`;

  return <div className="mx-auto w-full max-w-2xl space-y-5 pb-8">
    <PageHeader title={t("title")} description={row && action ? t("requestedBy", { client: row.client_name }) : undefined} />
    <Panel className="space-y-4 p-4 sm:p-6">
      {action ? <>
        <h2 className="text-base font-semibold text-[var(--ui-text)]">{preview?.summary}</h2>
        <dl className="divide-y divide-[var(--ui-border-subtle)]">
          {preview?.fields.map(({ label, value }, index) => <div key={`${label}-${index}`}
            className="grid gap-1 py-2.5 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-4">
            <dt className="text-sm font-medium text-[var(--ui-text-secondary)]">{label}</dt>
            <dd className="whitespace-pre-wrap break-words text-sm text-[var(--ui-text)]">{value}</dd>
          </div>)}
        </dl>
      </> : null}
      <p role="status" className="text-sm leading-6 text-[var(--ui-text-secondary)]">{t(status ?? "unavailable")}</p>
      {target ? <Button asChild variant="outline" size="sm"><Link href={target}>{t("openTarget")}</Link></Button> : null}

    </Panel>
    <Link className="text-sm font-medium text-[var(--ui-text-secondary)] underline underline-offset-4" href={settingsPath}>{t("back")}</Link>
  </div>;
}
