"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode, type RefObject } from "react";
import { useLocale, useTranslations } from "next-intl";
import { X } from "lucide-react";
import { Drawer } from "@/components/ui/drawer";
import { Panel } from "@/components/ui/panel";
import { VacationPolicySettings } from "@/components/administration/vacation-policy-settings";
import { WorkdaySettings } from "@/components/administration/workday-settings";
import { Button } from "@/components/ui/button";
import { applyAdministrationDecision, formatAdministrationDateRange, type AdministrationModel, type AdministrationRequest } from "@/lib/administration";
import { getTimeOffStatusBadgeStyle } from "@/lib/semantic-styles";
import { updateTimeOffRequest, type TimeOffMutationResult } from "@/lib/time-off-request-client";
import type { CalendarItem } from "@/types/calendar";

const typeKey = (type: AdministrationRequest["requestType"]) => ({ vacation: "vacation", day_off: "dayOff", medical_appointment: "medicalAppointment", sick_leave: "sickLeave", other: "other" } as const)[type];

export function AdministrationWorkspace({ initialData, requestId, settingsLinks }: { initialData: AdministrationModel; requestId?: string; settingsLinks: ReactNode }) {
  const t = useTranslations("Administration");
  const timeOff = useTranslations("TimeOff");
  const availability = useTranslations("Availability");
  const calendar = useTranslations("Calendar");
  const router = useRouter();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const mutationInFlight = useRef(false);
  const [data, setData] = useState(initialData);
  const [selected, setSelected] = useState<AdministrationRequest | null>(() => requestId ? [...initialData.pendingRequests, ...initialData.upcomingAbsences, ...initialData.recentDecisions].find((item) => item.id === requestId) ?? null : null);
  const [pendingRequestId, setPendingRequestId] = useState<string | null>(null);
  const [error, setError] = useState("");

  function openRequest(request: AdministrationRequest, trigger?: HTMLButtonElement, preserveError = false) {
    if (trigger) triggerRef.current = trigger;
    if (!preserveError) setError("");
    setSelected(request);
  }

  function update(request: AdministrationRequest) {
    setData((current) => applyAdministrationDecision(current, request));
    setSelected(null);
    router.refresh();
  }

  async function decide(request: AdministrationRequest, action: "approve" | "reject", reviewNote = "") {
    if (mutationInFlight.current) return false;
    if (action === "reject" && reviewNote && !window.confirm(timeOff("rejectConfirm"))) return false;
    mutationInFlight.current = true;
    setPendingRequestId(request.id);
    setError("");
    try {
      const result = await updateTimeOffRequest(request.id, action, reviewNote);
      if (result.requiresRefresh) {
        setSelected(null);
        router.refresh();
        return true;
      }
      if (!isResult(result) || !result.item) {
        setError(timeOff("requestUpdateFailed"));
        return false;
      }
      const item = result.item;
      const updated = { ...request, status: item.status, reviewNote: item.reviewNote, reviewedAt: item.reviewedAt, cancelledAt: null, approvalCount: result.approvalCount ?? request.approvalCount, requiredApprovalCount: result.requiredApprovalCount ?? request.requiredApprovalCount, hasCurrentAdminApproved: result.hasCurrentAdminApproved ?? request.hasCurrentAdminApproved };
      if (updated.status === "pending") {
        setData((current) => ({ ...current, pendingRequests: current.pendingRequests.map((candidate) => candidate.id === updated.id ? updated : candidate) }));
        setSelected(null);
        router.refresh();
        return true;
      }
      update(updated);
      return true;
    } catch (caught) { setError(caught instanceof Error ? caught.message : timeOff("requestUpdateFailed")); } finally {
      mutationInFlight.current = false;
      setPendingRequestId(null);
    }
    return false;
  }

  return <>
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <section aria-labelledby="team-absence-heading" className="min-w-0 space-y-4">
        <h2 id="team-absence-heading" className="text-sm font-semibold text-[var(--ui-text-secondary)]">{t("teamAbsences")}</h2>
        <Panel id="requests" className="p-4 shadow-none sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <SectionHeading title={t("requestsRequiringAction")} description={t("oldestFirst")} />
            <span className={`ui-numeric rounded-full px-2.5 py-1 text-xs font-semibold ${data.pendingRequests.length ? "bg-[var(--ui-warning-surface)] text-[var(--ui-warning-text)]" : "bg-[var(--ui-surface-muted)] text-[var(--ui-text-muted)]"}`}>{calendar("pending", { count: data.pendingRequests.length })}</span>
          </div>
          {data.pendingRequests.length ? <ul className="mt-4 divide-y divide-[var(--ui-border)] border-t border-[var(--ui-border)]">{data.pendingRequests.map((request) => <PendingRequestRow key={request.id} activeAdminCount={data.team.administrators} request={request} isPending={pendingRequestId === request.id} onApprove={(trigger) => { void decide(request, "approve").then((success) => { if (!success) openRequest(request, trigger, true); }); }} onOpen={(trigger) => openRequest(request, trigger)} />)}</ul> : <p className="mt-5 border-t border-[var(--ui-border)] pt-4 text-sm leading-6 text-[var(--ui-text-muted)]">{t("noRequests")}</p>}
        </Panel>
        <Panel id="upcoming" className="p-4 shadow-none sm:p-5">
          <SectionHeading title={availability("upcoming")} description={availability("description")} />
          {data.upcomingAbsences.length ? <ul className="mt-3 divide-y divide-[var(--ui-border)]">{data.upcomingAbsences.map((request) => <AvailabilityRow key={request.id} request={request} />)}</ul> : <p className="mt-4 text-sm leading-6 text-[var(--ui-text-muted)]">{availability("noApprovedDescription")}</p>}
        </Panel>
        <Panel className="p-4 shadow-none sm:p-5">
          <SectionHeading title={t("recentDecisions")} description={t("recentDescription")} />
          {data.recentDecisions.length ? <div className="mt-3 border-t border-[var(--ui-border)] md:max-h-72 md:overflow-y-auto md:pr-2" aria-label={t("recentHistory")}><ul className="divide-y divide-[var(--ui-border)]">{data.recentDecisions.map((request) => <DecisionRow key={request.id} request={request} />)}</ul></div> : <p className="mt-4 text-sm text-[var(--ui-text-muted)]">{t("noRecent")}</p>}
        </Panel>
      </section>
      <section aria-labelledby="studio-settings-heading" className="min-w-0 space-y-4">
        <h2 id="studio-settings-heading" className="text-sm font-semibold text-[var(--ui-text-secondary)]">{t("studioSettings")}</h2>
        {settingsLinks}
        <Panel className="p-4 shadow-none sm:p-5"><VacationPolicySettings studioId={data.studioId} initialPolicy={data.vacationPolicy} initialVisible={data.vacationVisibleToEmployees} /></Panel>
        <Panel className="p-4 shadow-none sm:p-5"><WorkdaySettings initialMinutes={data.standardWorkdayMinutes} initialGuide={data.workdayGuide} /></Panel>
      </section>
    </div>
    <RequestDrawer error={error} isPending={pendingRequestId === selected?.id} onClose={() => { if (!pendingRequestId) setSelected(null); }} onDecision={decide} request={selected} returnFocusRef={triggerRef} />
  </>;
}

function SectionHeading({ title, description }: { title: string; description: string }) {
  return <div className="min-w-0"><h3 className="text-base font-semibold text-[var(--ui-text)]">{title}</h3><p className="mt-1 text-sm leading-5 text-[var(--ui-text-muted)]">{description}</p></div>;
}

function PendingRequestRow({ activeAdminCount, request, isPending, onApprove, onOpen }: { activeAdminCount: number; request: AdministrationRequest; isPending: boolean; onApprove: (trigger: HTMLButtonElement) => void; onOpen: (trigger: HTMLButtonElement) => void }) {
  const timeOff = useTranslations("TimeOff"); const administration = useTranslations("Administration"); const locale = useLocale();
  const statusStyle = getTimeOffStatusBadgeStyle(request.status);
  const thresholdUnavailable = activeAdminCount < request.requiredApprovalCount;
  const approveDisabled = isPending || request.hasCurrentAdminApproved || thresholdUnavailable;
  return <li className="space-y-3 py-4 last:pb-0"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><p className="break-words font-semibold text-[var(--ui-text)]">{request.employeeName}</p><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${statusStyle.className}`}>{request.status === "pending" ? timeOff("request") : timeOff(request.status)}</span></div><p className="mt-1 break-words text-sm text-[var(--ui-text-secondary)]">{timeOff(typeKey(request.requestType))} · {formatAdministrationDateRange(request, locale)}</p><p className="mt-1 text-xs text-[var(--ui-text-muted)]">{request.employeeRole ?? administration("noJobTitle")}</p>{request.requiredApprovalCount > 1 ? <p className="mt-2 text-xs font-medium text-[var(--ui-text-secondary)]">{administration("approvalProgress", { approved: request.approvalCount, required: request.requiredApprovalCount })}</p> : null}{thresholdUnavailable ? <p className="mt-1 text-xs font-medium text-[var(--ui-danger-text)]">{administration("insufficientApprovers", { active: activeAdminCount, required: request.requiredApprovalCount })}</p> : null}</div><div className="min-w-0 text-sm text-[var(--ui-text-secondary)]"><p className="text-xs font-medium text-[var(--ui-text-muted)]">{administration("reason")}</p><p className="mt-1 whitespace-pre-wrap break-words">{request.privateNote || timeOff("noReason")}</p></div><div className="grid grid-cols-2 gap-2 pt-1 sm:flex sm:flex-wrap"><Button size="sm" variant="outline" className="col-span-2 min-h-11 sm:min-h-9" disabled={isPending} onClick={(event) => onOpen(event.currentTarget)}>{timeOff("viewDetails")}</Button><Button size="sm" className="min-h-11 sm:min-h-9" disabled={approveDisabled} onClick={(event) => onApprove(event.currentTarget)}>{isPending ? timeOff("updating") : request.hasCurrentAdminApproved ? administration("alreadyApproved") : timeOff("approve")}</Button><Button size="sm" variant="outline" className="min-h-11 sm:min-h-9" disabled={isPending} onClick={(event) => onOpen(event.currentTarget)}>{timeOff("reject")}</Button></div></li>;
}

function AvailabilityRow({ request }: { request: AdministrationRequest }) {
  const timeOff = useTranslations("TimeOff"); const locale = useLocale();
  const statusStyle = getTimeOffStatusBadgeStyle(request.status);
  return <li className="flex gap-3 py-3"><span aria-hidden="true" className={`mt-1.5 size-2 shrink-0 rounded-full ${statusStyle.className}`} /><div className="min-w-0"><p className="break-words text-sm font-medium text-[var(--ui-text)]">{request.employeeName}</p><p className="mt-1 break-words text-sm text-[var(--ui-text-secondary)]">{timeOff(typeKey(request.requestType))} · {formatAdministrationDateRange(request, locale)}</p></div></li>;
}

function DecisionRow({ request }: { request: AdministrationRequest }) {
  const timeOff = useTranslations("TimeOff"); const administration = useTranslations("Administration"); const locale = useLocale();
  const statusStyle = getTimeOffStatusBadgeStyle(request.status);
  return <li className="py-3"><p className="break-words text-sm font-medium text-[var(--ui-text-secondary)]">{request.employeeName}</p><p className="mt-1 break-words text-sm text-[var(--ui-text-muted)]">{timeOff(typeKey(request.requestType))} · {formatAdministrationDateRange(request, locale)}</p><div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${statusStyle.className}`}>{timeOff(request.status)}</span>{request.requiredApprovalCount > 1 && request.approvalCount > 0 ? <span className="text-xs font-medium text-[var(--ui-text-secondary)]">{administration("approvalProgress", { approved: request.approvalCount, required: request.requiredApprovalCount })}</span> : null}{request.reviewerName ? <p className="break-words text-xs text-[var(--ui-text-muted)]">{administration("reviewedBy", { name: request.reviewerName })}</p> : null}</div></li>;
}

function RequestDrawer({ error, isPending, onClose, onDecision, request, returnFocusRef }: { error: string; isPending: boolean; onClose: () => void; onDecision: (request: AdministrationRequest, action: "approve" | "reject", reviewNote?: string) => Promise<boolean>; request: AdministrationRequest | null; returnFocusRef: RefObject<HTMLButtonElement | null> }) {
  const timeOff = useTranslations("TimeOff"); const locale = useLocale();
  const closeRef = useRef<HTMLButtonElement>(null);
  const [reviewNote, setReviewNote] = useState("");
  if (!request) return null;
  const statusStyle = getTimeOffStatusBadgeStyle(request.status);
  return <Drawer isOpen onClose={onClose} initialFocusRef={closeRef} returnFocusRef={returnFocusRef} title={timeOff("requestDetails")} description={request.employeeName} className="w-full max-w-[34rem]"><header className="flex items-start justify-between gap-4 border-b border-[var(--ui-border)] px-5 py-4"><div className="min-w-0"><p className="text-xs font-semibold uppercase tracking-[.14em] text-[var(--ui-text-muted)]">{timeOff("request")}</p><h2 className="mt-1 break-words text-xl font-semibold text-[var(--ui-text)]">{request.employeeName}</h2></div><Button ref={closeRef} size="sm" variant="ghost" className="size-11 shrink-0 p-0" disabled={isPending} onClick={onClose} aria-label={timeOff("close")}><X className="size-4" /></Button></header><main className="flex min-h-0 flex-1 flex-col text-sm sm:overflow-y-auto sm:p-5">
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5 sm:flex-none sm:overflow-visible sm:p-0">{error ? <p role="alert" className="rounded-[var(--ui-radius-control)] border border-[var(--ui-danger-border)] bg-[var(--ui-danger-surface)] p-3 text-[var(--ui-danger-text)]">{error}</p> : null}<dl className="grid grid-cols-2 gap-4"><div><dt className="text-[var(--ui-text-muted)]">{timeOff("requestType")}</dt><dd className="mt-1 text-[var(--ui-text)]">{timeOff(typeKey(request.requestType))}</dd></div><div><dt className="text-[var(--ui-text-muted)]">{timeOff("status")}</dt><dd className="mt-1"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${statusStyle.className}`}>{timeOff(request.status)}</span></dd></div><div><dt className="text-[var(--ui-text-muted)]">{timeOff("when")}</dt><dd className="mt-1 break-words text-[var(--ui-text)]">{formatAdministrationDateRange(request, locale)}</dd></div><div><dt className="text-[var(--ui-text-muted)]">{timeOff("created")}</dt><dd className="mt-1 text-[var(--ui-text)]">{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(request.createdAt))}</dd></div></dl><section><h3 className="font-semibold text-[var(--ui-text)]">{timeOff("reason")}</h3><p className="mt-2 whitespace-pre-wrap break-words text-[var(--ui-text-secondary)]">{request.privateNote || timeOff("noReason")}</p></section>{request.status === "pending" ? <section className="space-y-3 border-t border-[var(--ui-border)] pt-5"><label className="grid gap-1.5 font-medium text-[var(--ui-text)]">{timeOff("reviewNote")}<textarea value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} maxLength={2000} rows={3} className="ui-form-control min-h-24 rounded-[var(--ui-radius-control)] border border-[var(--ui-border-strong)] p-3 font-normal text-[var(--ui-text)] max-sm:text-base" /></label></section> : null}
    </div>
    {request.status === "pending" ? <footer className="flex shrink-0 flex-wrap gap-2 border-t border-[var(--ui-border)] px-5 py-3 sm:mt-3 sm:border-0 sm:p-0"><Button disabled={isPending} onClick={() => void onDecision(request, "approve", reviewNote)}>{isPending ? timeOff("updating") : timeOff("approve")}</Button><Button disabled={isPending} variant="outline" onClick={() => void onDecision(request, "reject", reviewNote)}>{timeOff("reject")}</Button></footer> : null}
  </main></Drawer>;
}

function isResult(value: unknown): value is TimeOffMutationResult & { item: Extract<CalendarItem, { source: "time_off_request_admin" }> | null } { return typeof value === "object" && value !== null && "success" in value && value.success === true && "item" in value && (value.item === null || (typeof value.item === "object" && value.item !== null && "source" in value.item && value.item.source === "time_off_request_admin")); }
