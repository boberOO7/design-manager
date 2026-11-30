import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { z } from "zod";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { getInclusiveAllDayEndDate } from "@/lib/calendar-event-form";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { storedActionSchema, type StudioFlowAction } from "@/lib/studioflow-ai/action-inputs";
import { areAiActionsEnabled, getAiIntegrationConfig } from "@/lib/studioflow-ai/config";
import { executeApprovedAction } from "@/lib/studioflow-ai/execute-action";
import { withApprovedAiAction } from "@/lib/studioflow-ai/read-actor";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

const settingsPath = "/settings/ai-integrations";
const intentStatus = z.enum(["pending", "claimed", "declined", "completed", "failed", "uncertain", "expired"]);

async function actionDetails(action: StudioFlowAction) {
  const t = await getTranslations("AiIntegrationActions");
  const locale = await getLocale();
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Kyiv" });
  const dateOnly = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "Europe/Kyiv" });
  const peopleIds = action.operation === "create_calendar_event" ? action.request.attendeeIds
    : action.operation === "create_task" && action.request.assigneeId ? [action.request.assigneeId] : [];
  const members = peopleIds.length ? await (await createClient()).from("profiles").select("id,full_name").in("id", peopleIds) : null;
  const names = new Map(members?.data?.map((member) => [member.id, member.full_name]));
  const people = peopleIds.map((id) => names.get(id) ?? id).join(", ");
  switch (action.operation) {
    case "create_task":
      return [
        [t("project"), action.projectName], [t("name"), action.request.title],
        [t("stage"), action.request.stage], [t("priority"), action.request.priority],
        [t("assignee"), people], [t("description"), action.request.description],
        [t("milestones"), action.request.deadlines.map(({ targetStatus, dueDate }) =>
          `${t(`status_${targetStatus}`)} — ${dateOnly.format(new Date(`${dueDate}T12:00:00Z`))}`).join("\n")],
        [t("checklist"), action.request.checklist.map(({ title, weight }) => `${title} (${t("weight")}: ${weight})`).join("\n")],
      ];
    case "update_task_status":
      return [[t("project"), action.projectName], [t("task"), action.taskTitle],
        [t("currentStatus"), action.currentStatus], [t("newStatus"), action.request.status]];
    case "add_task_comment":
      return [[t("project"), action.projectName], [t("task"), action.taskTitle], [t("comment"), action.request.body]];
    case "create_calendar_event":
      return [
        [t("name"), action.request.title], [t("project"), action.projectName],
        [t("eventType"), t(`event_${action.request.eventType}`)],
        ...(action.request.eventType === "general" ? [[t("allDay"), t(action.request.allDay ? "yes" : "no")]] : []),
        [t("startsAt"), action.request.allDay
          ? dateOnly.format(new Date(action.request.startsAt)) : date.format(new Date(action.request.startsAt))],
        [t("endsAt"), action.request.allDay
          ? dateOnly.format(new Date(`${getInclusiveAllDayEndDate(action.request.endsAt)}T12:00:00Z`))
          : date.format(new Date(action.request.endsAt))],
        ...(action.request.meetingMode ? [[t("meetingMode"), t(`mode_${action.request.meetingMode}`)]] : []),
        [t("location"), action.request.location], [t("attendees"), people],
        [t("meetingUrl"), action.request.meetingUrl], [t("description"), action.request.description],
      ];
  }
}

export default async function AiActionApprovalPage({ params }: { params: Promise<{ intentId: string }> }) {
  const t = await getTranslations("AiIntegrationActions");
  const intentId = z.uuid().safeParse((await params).intentId);
  const config = getAiIntegrationConfig();
  const access = await resolveActiveStudioMembership();
  const enabled = areAiActionsEnabled();
  const lookup = config && enabled && access.status === "ACTIVE_STUDIO" && intentId.success
    ? await (await createClient()).rpc("ai_integration_get_action_intent", { p_id: intentId.data }) : null;
  const row = lookup?.error ? null : lookup?.data?.[0];
  const status = intentStatus.safeParse(row?.status).data;
  const action = storedActionSchema.safeParse(row?.payload).data;
  const pending = status === "pending" && Boolean(action);
  const id = intentId.data;
  const fingerprint = row?.fingerprint;
  const renderedOrigin = config?.origin;
  const renderedUser = access.status === "ACTIVE_STUDIO" ? access.membership.authenticatedUserId : null;

  async function decide(form: FormData) {
    "use server";
    const liveConfig = getAiIntegrationConfig();
    if (!id || !fingerprint || !liveConfig || !areAiActionsEnabled()
      || liveConfig.origin !== renderedOrigin || (await headers()).get("Origin") !== liveConfig.origin) return;
    const actor = await resolveActiveStudioMembership();
    if (actor.status !== "ACTIVE_STUDIO" || actor.membership.authenticatedUserId !== renderedUser) return;
    const decision = form.get("decision");
    if (decision !== "allow" && decision !== "deny") return;
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("ai_integration_claim_action", {
      p_id: id, p_fingerprint: fingerprint, p_approve: decision === "allow",
    });
    const claim = !error && data?.[0];
    if (claim) {
      const stored = storedActionSchema.safeParse(claim.payload).data;
      const admin = createAdminClient();
      const ticket = stored?.operation === claim.operation ? await admin.rpc("ai_integration_issue_execution_ticket", {
        p_id: id, p_grant_id: claim.grant_id, p_user_id: actor.membership.authenticatedUserId,
      }) : null;
      const outcome = stored && ticket && !ticket.error && ticket.data
        ? await withApprovedAiAction(
          { userId: actor.membership.authenticatedUserId, studioId: actor.membership.studio_id },
          { id, operation: stored.operation, ticket: ticket.data },
          () => executeApprovedAction(stored, liveConfig.origin),
        ).then((result) => result.authorized ? result.value : "failed" as const).catch(() => "uncertain" as const)
        : "failed";
      await admin.rpc("ai_integration_finish_action", {
        p_id: id, p_grant_id: claim.grant_id, p_status: outcome,
      });
    }
    redirect(`${settingsPath}/actions/${id}`);
  }

  const details = action ? await actionDetails(action) : [];
  const target = action?.operation === "create_task" ? `/projects/${action.request.projectId}`
    : action?.operation === "create_calendar_event" ? "/calendar"
      : action && `/projects/${action.projectId}?task=${action.request.taskId}`;

  return <div className="mx-auto w-full max-w-2xl space-y-5 pb-8">
    <PageHeader title={t("title")} description={row && action ? t("requestedBy", { client: row.client_name }) : undefined} />
    <Panel className="space-y-4 p-4 sm:p-6">
      {action ? <>
        <h2 className="text-base font-semibold text-[var(--ui-text)]">{t(action.operation)}</h2>
        <dl className="divide-y divide-[var(--ui-border-subtle)]">
          {details.filter(([, value]) => Boolean(value)).map(([label, value]) => <div key={label}
            className="grid gap-1 py-2.5 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-4">
            <dt className="text-sm font-medium text-[var(--ui-text-secondary)]">{label}</dt>
            <dd className="whitespace-pre-wrap break-words text-sm text-[var(--ui-text)]">{value}</dd>
          </div>)}
        </dl>
      </> : null}
      <p role="status" className="text-sm leading-6 text-[var(--ui-text-secondary)]">{t(status ?? "unavailable")}</p>
      {target ? <Button asChild variant="outline" size="sm"><Link href={target}>{t("openTarget")}</Link></Button> : null}
      {pending ? <form action={decide} className="flex flex-wrap justify-end gap-2">
        <Button type="submit" variant="outline" name="decision" value="deny">{t("deny")}</Button>
        <Button type="submit" name="decision" value="allow">{t("allow")}</Button>
      </form> : null}
    </Panel>
    <Link className="text-sm font-medium text-[var(--ui-text-secondary)] underline underline-offset-4" href={settingsPath}>{t("back")}</Link>
  </div>;
}
