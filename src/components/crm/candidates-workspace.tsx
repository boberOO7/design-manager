"use client";

import { useSearchParams } from "next/navigation";
import * as Popover from "@radix-ui/react-popover";
import { CalendarDays, CircleDot, ExternalLink, FileText, Link as LinkIcon, Mail, MoreHorizontal, Pencil, Phone, Trash2, UserRound, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { createCandidate, deleteCandidate, loadCandidateCycles, saveCandidateEditor, startRecruitingCycle } from "@/app/(app)/crm/actions";
import { CrmAddButton, CrmTableHead, CandidateStatusLabel, CandidatesToolbar } from "@/components/crm/crm-list-presentation";
import motion from "@/components/crm/crm-list-motion.module.css";
import mobile from "@/components/ui/dialog-mobile.module.css";
import { CrmShell } from "@/components/crm/crm-shell";
import { CrmActionForm } from "@/components/crm/action-form";
import { AdminField, TextField } from "@/components/crm/crm-fields";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { FormField, Input, Textarea } from "@/components/ui/form-field";
import { PhoneInput } from "@/components/ui/phone-input";
import { Select, SelectItem } from "@/components/ui/select";
import { TimePicker } from "@/components/ui/time-picker";
import { UserAvatar } from "@/components/ui/user-avatar";
import { phoneDisplay } from "@/lib/ukrainian-phone";
import type { CrmAdmin, CrmCandidate, CrmCandidateSummary, CrmRecruitingCycle } from "@/data/queries/crm";
import { instantToWallInput } from "@/lib/calendar";
import { filterCandidates, isCandidateStatusFilter } from "@/lib/crm";
import { updateCrmListFilter } from "@/components/crm/list-filters";
import { getCanonicalRoleTranslationKey } from "@/lib/professional-roles";
import type { ProfessionalRole } from "@/lib/validation/employee-invitation";
import { CRM_LEAD_SOURCE_KEYS, getCrmLeadSourceFormValues, RECRUITING_OUTCOMES, RECRUITING_STAGES } from "@/lib/validation/crm";

type CycleLoader = (id: string) => Promise<CrmRecruitingCycle[] | null>;

function isNestedInteractiveTarget(target: EventTarget | null, row: HTMLElement) {
  if (!(target instanceof Element)) return false;
  const interactiveTarget = target.closest("a, button, input, select, textarea, [role='button'], [role='link'], [role='menuitem']");
  return interactiveTarget !== null && interactiveTarget !== row;
}

function positionLabel(value: string, roles: ReturnType<typeof useTranslations>) {
  const key = getCanonicalRoleTranslationKey(value);
  return key ? roles(key) : value;
}

function PositionField({ defaultValue, error, positions }: { defaultValue?: string | null; error?: string; positions: readonly ProfessionalRole[] }) {
  const t = useTranslations("Crm");
  const roles = useTranslations("Roles");
  const [selection, setSelection] = useState<ProfessionalRole | "">(positions.includes(defaultValue as ProfessionalRole) ? defaultValue as ProfessionalRole : "");
  const preservedValue = defaultValue && !positions.includes(defaultValue as ProfessionalRole) ? defaultValue : "";
  return <FormField as="div" label={t("fields.position")} error={error}><input type="hidden" name="target_position" value={selection || preservedValue} /><Select value={selection} onValueChange={(value) => setSelection(value as ProfessionalRole | "")} placeholder={t("sourceOptions.notSpecified")}><SelectItem value="">{t("sourceOptions.notSpecified")}</SelectItem>{positions.map((position) => <SelectItem key={position} value={position}>{positionLabel(position, roles)}</SelectItem>)}</Select></FormField>;
}

function CandidateSourceField({ customError, defaultValue, error }: { customError?: string; defaultValue?: string | null; error?: string }) {
  const t = useTranslations("Crm");
  const initial = getCrmLeadSourceFormValues(defaultValue);
  const [source, setSource] = useState(initial.source);
  const [customSource, setCustomSource] = useState(initial.sourceCustom);
  return <>
    <FormField as="div" label={t("fields.source")} error={error} optional><Select name="source" value={source} onValueChange={(value) => { if (value === "" || value === "other" || CRM_LEAD_SOURCE_KEYS.includes(value as typeof CRM_LEAD_SOURCE_KEYS[number])) setSource(value as typeof source); if (value !== "other") setCustomSource(""); }}><SelectItem value="">{t("sourceOptions.notSpecified")}</SelectItem>{CRM_LEAD_SOURCE_KEYS.map((key) => <SelectItem key={key} value={key}>{t(`sourceOptions.${key}`)}</SelectItem>)}<SelectItem value="other">{t("sourceOptions.other")}</SelectItem></Select></FormField>
    {source === "other" ? <FormField label={t("fields.sourceCustom")} error={customError} optional><Input name="source_custom" value={customSource} maxLength={160} onChange={(event) => setCustomSource(event.target.value)} aria-invalid={Boolean(customError)} /></FormField> : <input type="hidden" name="source_custom" value="" />}
  </>;
}

function CandidateContactFields({ admins, candidate, fieldErrors, includePosition, positions }: { admins: CrmAdmin[]; candidate?: CrmCandidateSummary | null; fieldErrors?: Record<string, string>; includePosition: boolean; positions: readonly ProfessionalRole[] }) {
  const t = useTranslations("Crm");
  return <div className="grid gap-4 sm:grid-cols-2">
    <TextField name="full_name" label={t("fields.fullName")} defaultValue={candidate?.full_name} required initialFocus error={fieldErrors?.full_name} />
    {includePosition ? <PositionField positions={positions} error={fieldErrors?.target_position} /> : null}
    <TextField name="email" label={t("fields.email")} type="email" autoComplete="off" placeholder={t("fields.emailPlaceholder")} defaultValue={candidate?.email} error={fieldErrors?.email} />
    <FormField label={t("fields.phone")} error={fieldErrors?.phone} optional><PhoneInput autoComplete="off" countryCode="UA" preserveInternational name="phone" defaultValue={candidate?.phone} placeholder="+380 (XX) XXX-XX-XX" aria-invalid={Boolean(fieldErrors?.phone)} /></FormField>
    <TextField name="external_profile_url" label={t("fields.profileLink")} type="url" autoComplete="off" placeholder="https://…" defaultValue={candidate?.external_profile_url} error={fieldErrors?.external_profile_url} />
    <CandidateSourceField customError={fieldErrors?.source_custom} defaultValue={candidate?.source} error={fieldErrors?.source} />
    <AdminField admins={admins} defaultValue={candidate?.responsible_admin_id} error={fieldErrors?.responsible_admin_id} label={t("fields.responsible")} emptyLabel={t("notAssigned")} />
  </div>;
}

function CandidateCycleFields({ cycle, fieldErrors, positions }: { cycle?: CrmRecruitingCycle; fieldErrors?: Record<string, string>; positions: readonly ProfessionalRole[] }) {
  const t = useTranslations("Crm");
  const locale = useLocale();
  const initialInterview = cycle?.interview_at ? instantToWallInput(cycle.interview_at) : "";
  const [interviewDate, setInterviewDate] = useState(initialInterview.slice(0, 10));
  const [interviewTime, setInterviewTime] = useState(initialInterview.slice(11) || "00:00");
  return <><div className="grid gap-4 sm:grid-cols-2"><PositionField positions={positions} defaultValue={cycle?.target_position} error={fieldErrors?.target_position} /><FormField as="div" label={t("fields.stage")} error={fieldErrors?.stage}><Select aria-invalid={Boolean(fieldErrors?.stage)} name="stage" defaultValue={cycle?.stage ?? "new"}>{RECRUITING_STAGES.map((value) => <SelectItem key={value} value={value} textValue={t(`candidateStage.${value}`)}><CandidateStatusLabel status={value} label={t(`candidateStage.${value}`)} /></SelectItem>)}</Select></FormField><FormField as="div" label={t("fields.outcome")} error={fieldErrors?.outcome} optional><Select aria-invalid={Boolean(fieldErrors?.outcome)} name="outcome" defaultValue={cycle?.outcome ?? ""} placeholder="—"><SelectItem value="">—</SelectItem>{RECRUITING_OUTCOMES.map((value) => <SelectItem key={value} value={value} textValue={t(`candidateOutcome.${value}`)}><CandidateStatusLabel status={value} label={t(`candidateOutcome.${value}`)} /></SelectItem>)}</Select></FormField><FormField as="div" label={t("fields.nextContact")} error={fieldErrors?.next_contact_date} optional><DatePicker name="next_contact_date" defaultValue={cycle?.next_contact_date ?? ""} locale={locale} invalid={Boolean(fieldErrors?.next_contact_date)} /></FormField><FormField as="div" label={t("fields.interviewDate")} error={fieldErrors?.interview_at} optional><input type="hidden" name="interview_at" value={interviewDate ? `${interviewDate}T${interviewTime}` : ""} /><div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_7rem]"><DatePicker aria-label={t("fields.interviewDate")} locale={locale} value={interviewDate} onValueChange={setInterviewDate} invalid={Boolean(fieldErrors?.interview_at)} /><TimePicker aria-label={t("followUp.time")} className="min-w-0" locale={locale} value={interviewTime} disabled={!interviewDate} onValueChange={setInterviewTime} /></div></FormField></div><div className="mt-4 grid gap-4"><FormField label={t("fields.interviewNotes")} error={fieldErrors?.interview_notes} optional><Textarea className="resize-y" name="interview_notes" rows={3} defaultValue={cycle?.interview_notes ?? ""} aria-invalid={Boolean(fieldErrors?.interview_notes)} /></FormField><FormField label={t("fields.testResult")} error={fieldErrors?.test_task_result} optional><Textarea className="resize-y" name="test_task_result" rows={3} defaultValue={cycle?.test_task_result ?? ""} aria-invalid={Boolean(fieldErrors?.test_task_result)} /></FormField></div></>;
}

export function CandidatesWorkspace({ admins, candidates, positions }: { admins: CrmAdmin[]; candidates: CrmCandidateSummary[]; positions: readonly ProfessionalRole[] }) {
  const t = useTranslations("Crm");
  const locale = useLocale();
  const searchParams = useSearchParams();
  const query = searchParams.get("q") ?? "";
  const statusParam = searchParams.get("status") ?? "";
  const status = isCandidateStatusFilter(statusParam) ? statusParam : "active";
  const position = searchParams.get("position") ?? "";
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get("candidate"));
  const selected = candidates.find((candidate) => candidate.id === selectedId) ?? null;
  const [view, setView] = useState<"detail" | "edit">("detail");
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const roles = useTranslations("Roles");
  const visible = useMemo(() => filterCandidates(candidates, query, status, position), [candidates, position, query, status]);
  const cache = useRef<{ candidates: CrmCandidateSummary[]; requests: Map<string, ReturnType<typeof loadCandidateCycles>> } | null>(null);
  const loadCycles = useCallback<CycleLoader>((id) => {
    if (cache.current?.candidates !== candidates) cache.current = { candidates, requests: new Map() };
    const requests = cache.current.requests;
    const existing = requests.get(id);
    if (existing) return existing;
    const request = loadCandidateCycles(id).catch(() => null).then((cycles) => {
      if (cycles === null) requests.delete(id);
      return cycles;
    });
    requests.set(id, request);
    return request;
  }, [candidates]);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ id: string; snapshot: CrmCandidateSummary[]; cycles: CrmRecruitingCycle[] | null } | null>(null);
  // Keep the submitted editor mounted until its existing onSuccess closes it.
  // Reopening uses the new authoritative snapshot and reloads history as needed.
  const selectedExists = selected !== null;
  const editingLoadedRecord = view === "edit" && loaded?.id === selectedId;
  useEffect(() => {
    if (!selectedId || !selectedExists || deleting || editingLoadedRecord) return;
    let cancelled = false;
    void loadCycles(selectedId).then((cycles) => { if (!cancelled) setLoaded({ id: selectedId, snapshot: candidates, cycles }); });
    return () => { cancelled = true; };
  }, [selectedId, selectedExists, candidates, loadCycles, attempt, deleting, editingLoadedRecord]);
  const current = loaded?.id === selectedId && (loaded?.snapshot === candidates || editingLoadedRecord) ? loaded : null;
  const cycles = current?.cycles ?? null;
  const latest = cycles?.[0];
  function openRecord(candidate: CrmCandidateSummary) { setSelectedId(candidate.id); setView("detail"); }
  const closeRecord = () => { setSelectedId(null); setView("detail"); };
  async function remove() { if (!selected || !window.confirm(t("deleteCandidateConfirm", { name: selected.full_name }))) return; setDeleting(true); const result = await deleteCandidate(selected.id); setDeleting(false); if (result.error) { window.alert(result.error); return; } closeRecord(); }

  return <CrmShell action={<CrmAddButton section="candidates" onClick={() => setCreating(true)} />}>
    <div data-crm-records className="rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)] bg-[var(--ui-surface)]">
      <CandidatesToolbar query={query} onQueryChange={(value) => updateCrmListFilter("q", value)} status={status} onStatusChange={(value) => updateCrmListFilter("status", value === "active" ? "" : value)} position={position} onPositionChange={(value) => updateCrmListFilter("position", value)} positions={positions} />
      {visible.length ? <div><table role="table" aria-label={t("candidates.title")} className="block w-full text-left text-sm lg:table lg:table-fixed">
        <CrmTableHead section="candidates" />
        <tbody role="rowgroup" className={`${motion.rows} block divide-y divide-[var(--ui-border)] lg:table-row-group`}>{visible.map((candidate) => { const cycle = candidate.cycles[0]; return <tr
          role="row"
          key={candidate.id}
          onClick={(event) => { if (!isNestedInteractiveTarget(event.target, event.currentTarget)) openRecord(candidate); }}
          className="grid cursor-pointer grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-4 gap-y-3 px-4 py-4 outline-none transition-colors duration-200 hover:bg-[var(--ui-surface-subtle)] focus-within:bg-[var(--ui-surface-subtle)] focus-within:ring-2 focus-within:ring-inset focus-within:ring-[var(--ui-focus)] motion-reduce:transition-none lg:table-row lg:p-0"
        >
          <td role="cell" className="col-span-2 min-w-0 lg:px-4 lg:py-4"><div className="flex min-w-0 flex-col items-start gap-1">
            <button data-crm-record-open type="button" aria-label={t("candidates.openRecord", { name: candidate.full_name })} onClick={() => openRecord(candidate)} className="max-w-full rounded-sm text-left font-semibold text-[var(--ui-text)] outline-none [overflow-wrap:anywhere]">{candidate.full_name}</button>
            {candidate.email ? <p className="max-w-full text-xs text-[var(--ui-text-muted)] [overflow-wrap:anywhere]">{candidate.email}</p> : null}
            {candidate.phone ? <a href={`tel:${candidate.phone}`} className="whitespace-nowrap rounded-sm text-xs tabular-nums text-[var(--ui-text-secondary)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]">{phoneDisplay(candidate.phone)}</a> : null}
          </div></td>
          <td role="cell" className="col-span-2 row-start-2 min-w-0 text-[var(--ui-text-secondary)] lg:px-4 lg:py-4"><span className="[overflow-wrap:anywhere]">{cycle ? positionLabel(cycle.target_position, roles) : "—"}</span></td>
          <td role="cell" className="col-span-2 row-start-3 min-w-0 sm:col-span-1 lg:px-4 lg:py-4">
            {cycle ? <CandidateStatusLabel status={cycle.outcome ?? cycle.stage} label={cycle.outcome ? t(`candidateOutcome.${cycle.outcome}`) : t(`candidateStage.${cycle.stage}`)} /> : "—"}
            <div className="mt-2 text-xs text-[var(--ui-text-muted)]">{candidate.responsibleAdmin ? <span className="flex items-center gap-2"><UserAvatar decorative imageUrl={candidate.responsibleAdmin.avatar_url} name={candidate.responsibleAdmin.name} size="board" /><span className="[overflow-wrap:anywhere]">{candidate.responsibleAdmin.name}</span></span> : t("notAssigned")}</div>
          </td>
          <td role="cell" className="col-span-2 row-start-4 min-w-0 sm:col-span-1 sm:col-start-2 sm:row-start-3 lg:px-4 lg:py-4"><div className="flex flex-wrap items-baseline gap-x-2 gap-y-1"><span className="text-xs text-[var(--ui-text-muted)] lg:sr-only">{t("candidates.columns.nextContact")}</span>{cycle?.next_contact_date ? <time className="text-xs tabular-nums text-[var(--ui-text-secondary)]" dateTime={cycle.next_contact_date}>{formatDate(cycle.next_contact_date, locale)}</time> : <span className="text-sm text-[var(--ui-text-muted)]">—</span>}</div></td>
        </tr>; })}</tbody>
      </table></div> : <EmptyState title={query || position || status !== "active" ? t("empty.filteredTitle") : t("candidates.emptyTitle")} description={query || position || status !== "active" ? t("empty.filteredDescription") : t("candidates.emptyDescription")} />}
    </div>
    <Dialog headerClassName={mobile.dialogHeader} isOpen={creating} onRequestClose={() => setCreating(false)} closeLabel={t("close")} title={t("candidates.add")} description={t("candidates.createDescription")}><div className="min-h-0 overflow-y-auto p-4 max-sm:scroll-pb-20 sm:p-6"><CrmActionForm action={createCandidate} submitLabel={t("save")} onSuccess={() => setCreating(false)}>{(state) => <><CandidateContactFields admins={admins} positions={positions} includePosition={false} fieldErrors={state.fieldErrors} /><CandidateCycleFields positions={positions} fieldErrors={state.fieldErrors} /></>}</CrmActionForm></div></Dialog>
    <Dialog headerClassName={mobile.dialogHeader} isOpen={Boolean(selected)} onRequestClose={() => { if (!deleting) { setSelectedId(null); setView("detail"); } }} closeLabel={t("close")} title={selected?.full_name} description={view === "detail" ? t("candidates.detailDescription") : t("candidates.editDescription")} className="max-w-[60rem]" closeDisabled={deleting} headerActions={selected && cycles && view === "detail" ? <CandidateHeaderActions deleting={deleting} onDelete={() => void remove()} onEdit={() => setView("edit")} /> : undefined}>{selected ? !cycles ? <div className="p-4 sm:p-6">{!current ? <p role="status" className="text-sm text-[var(--ui-text-muted)]">{t("candidates.loadingCycles")}</p> : <><p role="alert" className="text-sm text-[var(--ui-danger-text)]">{t("candidates.loadCyclesError")}</p><Button variant="ghost" onClick={() => { setLoaded(null); setAttempt((value) => value + 1); }}>{t("candidates.retryCycles")}</Button></>}</div> : view === "detail" ? <CandidateDetail candidate={{ ...selected, cycles }} locale={locale} /> : <div className="min-h-0 overflow-y-auto p-4 max-sm:scroll-pb-20 sm:p-6">{latest ? <CrmActionForm action={saveCandidateEditor.bind(null, selected.id, latest.id)} submitLabel={t("save")} cancelLabel={t("cancel")} onCancel={() => setView("detail")} onSuccess={closeRecord}>{(state) => <><CandidateContactFields admins={admins} positions={positions} candidate={selected} includePosition={false} fieldErrors={state.fieldErrors} /><CandidateCycleFields cycle={latest} positions={positions} fieldErrors={state.fieldErrors} /></>}</CrmActionForm> : null}{latest?.outcome ? <section className="mt-8 border-t border-[var(--ui-border)] pt-6"><h3 className="text-sm font-semibold text-[var(--ui-text)]">{t("candidates.startCycle")}</h3><p className="mt-1 text-sm text-[var(--ui-text-muted)]">{t("candidates.startCycleDescription")}</p><CrmActionForm action={startRecruitingCycle.bind(null, selected.id)} submitLabel={t("candidates.startCycle")} onSuccess={closeRecord}>{(state) => <PositionField positions={positions} error={state.fieldErrors?.target_position} />}</CrmActionForm></section> : null}</div> : null}</Dialog>
  </CrmShell>;
}

function CandidateHeaderActions({ deleting, onDelete, onEdit }: { deleting: boolean; onDelete: () => void; onEdit: () => void }) {
  const t = useTranslations("Crm"); const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null); const setMenuTriggerRef = useCallback((node: HTMLButtonElement | null) => setPortalContainer(node?.closest<HTMLElement>("dialog, [role='dialog']") ?? null), []); const [menuOpen, setMenuOpen] = useState(false);
  return <><Button type="button" variant="ghost" className="h-11 px-3 max-sm:gap-2" onClick={onEdit} aria-label={t("edit")}><Pencil className="size-4" aria-hidden="true" /><span>{t("edit")}</span></Button><Popover.Root open={menuOpen} onOpenChange={setMenuOpen}><Popover.Trigger asChild><Button ref={setMenuTriggerRef} type="button" variant="ghost" className="size-11 p-0" aria-label={t("recordActions")}><MoreHorizontal className="size-5" aria-hidden="true" /></Button></Popover.Trigger><Popover.Portal container={portalContainer ?? undefined}><Popover.Content align="end" sideOffset={6} className="z-[80] min-w-48 rounded-[var(--ui-radius-control)] border border-[var(--ui-border)] bg-[var(--ui-surface)] p-1 shadow-[var(--ui-shadow-popover)]"><button type="button" disabled={deleting} onClick={() => { setMenuOpen(false); onDelete(); }} className="flex min-h-11 w-full items-center gap-2 rounded-[calc(var(--ui-radius-control)-0.125rem)] px-3 text-left text-sm font-medium text-[var(--ui-danger-text)] outline-none transition-colors hover:bg-[var(--ui-danger-surface)] focus-visible:bg-[var(--ui-danger-surface)] disabled:cursor-not-allowed disabled:opacity-50"><Trash2 className="size-4" aria-hidden="true" />{deleting ? t("deleting") : t("delete")}</button></Popover.Content></Popover.Portal></Popover.Root></>;
}

function CandidateDetail({ candidate, locale }: { candidate: CrmCandidate; locale: string }) {
  const t = useTranslations("Crm"); const roles = useTranslations("Roles"); const cycle = candidate.cycles[0];
  return <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6"><dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:gap-x-6 sm:gap-y-5"><DetailField icon={Mail} wide label={t("fields.email")} value={candidate.email ? <a className="font-medium text-[var(--ui-text)] hover:underline" href={`mailto:${candidate.email}`}>{candidate.email}</a> : null} /><DetailField icon={Phone} label={t("fields.phone")} value={candidate.phone ? <a className="font-medium text-[var(--ui-text)] hover:underline" href={`tel:${candidate.phone}`}>{candidate.phone}</a> : null} /><DetailField icon={UserRound} wide label={t("fields.responsible")} value={candidate.responsibleAdmin?.name ?? t("notAssigned")} /><DetailField icon={LinkIcon} wide label={t("fields.profileLink")} value={candidate.external_profile_url ? <a className="inline-flex items-center gap-1 font-medium text-[var(--ui-text)] hover:underline" href={candidate.external_profile_url} target="_blank" rel="noreferrer"><ExternalLink className="size-3.5 shrink-0" aria-hidden="true" />{t("openProfile")}</a> : null} /><DetailField icon={FileText} wide label={t("fields.source")} value={candidate.source} /></dl>{cycle ? <section className="mt-6 border-t border-[var(--ui-border)] pt-5"><h3 className="mb-5 text-sm font-semibold text-[var(--ui-text)]">{cycle.outcome ? t("candidates.latestCycle") : t("candidates.currentCycle")}</h3><dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:gap-x-6 sm:gap-y-5"><DetailField icon={UserRound} label={t("fields.position")} value={positionLabel(cycle.target_position, roles)} /><DetailField icon={CircleDot} label={t("fields.stage")} value={<CandidateStatusLabel status={cycle.outcome ?? cycle.stage} label={cycle.outcome ? t(`candidateOutcome.${cycle.outcome}`) : t(`candidateStage.${cycle.stage}`)} />} /><DetailField icon={CalendarDays} label={t("fields.nextContact")} value={formatDate(cycle.next_contact_date, locale)} /><DetailField icon={CalendarDays} label={t("fields.interviewDate")} value={formatDateTime(cycle.interview_at, locale)} /><DetailField icon={FileText} label={t("fields.interviewNotes")} value={cycle.interview_notes} multiline /><DetailField icon={FileText} label={t("fields.testResult")} value={cycle.test_task_result} multiline /></dl></section> : null}{candidate.cycles.length > 1 ? <section className="mt-8 border-t border-[var(--ui-border)] pt-6"><h3 className="mb-4 text-sm font-semibold uppercase tracking-wide text-[var(--ui-text-muted)]">{t("candidates.history")}</h3><div className="space-y-3">{candidate.cycles.slice(1).map((previousCycle) => <article key={previousCycle.id} className="rounded-[var(--ui-radius-control)] border border-[var(--ui-border)] bg-[var(--ui-surface-subtle)] p-4"><div className="flex flex-wrap items-center justify-between gap-2"><p className="min-w-0 font-medium text-[var(--ui-text)] [overflow-wrap:anywhere]">{positionLabel(previousCycle.target_position, roles)}</p><span className="text-xs text-[var(--ui-text-muted)]">{t("candidates.cycleStarted", { date: formatDateTime(previousCycle.started_at, locale) ?? "—" })}</span></div><p className="mt-1 text-sm text-[var(--ui-text-secondary)]"><CandidateStatusLabel status={previousCycle.outcome ?? previousCycle.stage} label={previousCycle.outcome ? t(`candidateOutcome.${previousCycle.outcome}`) : t(`candidateStage.${previousCycle.stage}`)} /></p></article>)}</div></section> : null}</div>;
}

function DetailField({ icon: Icon, label, multiline = false, value, wide = false }: { icon: LucideIcon; label: string; multiline?: boolean; wide?: boolean; value: React.ReactNode }) { const hasValue = value !== null && value !== undefined && value !== ""; return <div className={multiline ? "min-w-0 col-span-full" : wide ? "min-w-0 max-sm:col-span-full" : "min-w-0"}><dt className="flex min-w-0 items-center gap-2.5 text-xs font-medium text-[var(--ui-text-muted)]"><Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.8} /><span>{label}</span></dt><dd className={`ml-[1.625rem] mt-1 min-w-0 text-sm [overflow-wrap:anywhere] ${hasValue ? "text-[var(--ui-text)]" : "text-[var(--ui-text-muted)]"} ${multiline ? "whitespace-pre-wrap leading-6" : "leading-5"}`}>{hasValue ? value : "—"}</dd></div>; }
function formatDate(value: string | null, locale: string) { return value ? new Intl.DateTimeFormat(locale).format(new Date(`${value}T12:00:00`)) : null; }
function formatDateTime(value: string | null, locale: string) { return value ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : null; }
