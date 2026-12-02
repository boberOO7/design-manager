"use client";

import { startTransition, useActionState, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { MessageSquarePlus, Settings2, Star, Trash2 } from "lucide-react";
import { addContractorReview, deleteContractor, saveContractorBlacklist, saveContractorRating, setContractorRecommendation, type ContractorProfileActionState } from "@/app/(app)/contractors/actions";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { AutoResizeTextarea } from "@/components/ui/auto-resize-textarea";
import { FormField } from "@/components/ui/form-field";
import { Select, SelectItem } from "@/components/ui/select";
import { CONTRACTOR_RATING_CRITERIA, type ContractorScores } from "@/lib/contractor-profile";
import { ContractorDisclosure } from "./contractor-disclosure";
import { ContractorStarRating } from "./contractor-star-rating";

function dispatchProfileForm(event: FormEvent<HTMLFormElement>, dispatch: (payload: FormData) => void) {
  event.preventDefault();
  const submitter = event.nativeEvent instanceof SubmitEvent ? event.nativeEvent.submitter : null;
  const values = new FormData(event.currentTarget, submitter);
  startTransition(() => dispatch(values));
}

function FormResult({ state }: { state: ContractorProfileActionState }) {
  const t = useTranslations("Contractors.profile");
  if (state.error) return <p role="alert" className="text-sm text-[var(--ui-danger-text)]">{state.error}</p>;
  if (state.saved) return <p role="status" className="text-sm text-[var(--ui-success-text)]">{t("savedMessage")}</p>;
  return null;
}

export function ContractorReviews({ contractorId, projects, count, children }: {
  contractorId: string; projects: { id: string; name: string }[]; count: number; children: ReactNode;
}) {
  const t = useTranslations("Contractors");
  const [state, dispatch, pending] = useActionState(addContractorReview.bind(null, contractorId), {});
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState<ContractorProfileActionState | null>(null);
  const [body, setBody] = useState("");
  const [project, setProject] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const editorId = useId();
  useEffect(() => {
    if (open) input.current?.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    if (!state.saved) return;
    setBody("");
    setProject("");
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }, [state]);
  return <section className="min-w-0 p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <div className="flex items-baseline gap-2">
        <h2 className="text-base font-semibold">{t("profile.reviews")}</h2>
        {count ? <span className="ui-numeric text-sm text-[var(--ui-text-muted)]">{count}</span> : null}
      </div>
      <Button ref={trigger} type="button" variant="outline" size="sm" className="min-h-10 gap-2"
        aria-expanded={open} aria-controls={editorId} disabled={pending} onClick={() => { setDismissed(state); setOpen(!open); }}>
        <MessageSquarePlus aria-hidden="true" className="size-4" />{t("profile.writeReview")}
      </Button>
    </div>
    <div id={editorId} inert={!open} className={`grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
      <div className="min-h-0 overflow-hidden">
        <form className="space-y-3 px-1 pb-1 pt-3" onSubmit={(event) => dispatchProfileForm(event, dispatch)}>
          <FormField label={t("profile.reviewBody")}><AutoResizeTextarea ref={input} required rows={2} name="body" value={body}
            onChange={event => { setBody(event.target.value); setDismissed(state); }} className="text-sm leading-relaxed" disabled={pending} /></FormField>
          {projects.length ? <FormField as="div" label={t("profile.reviewProject")}>
            <Select name="projectId" aria-label={t("profile.reviewProject")} value={project}
              onValueChange={value => { setProject(value); setDismissed(state); }} searchPlaceholder={t("profile.searchOptions")} disabled={pending}>
              <SelectItem value="">{t("profile.unspecified")}</SelectItem>
              {projects.map(({ id, name }) => <SelectItem value={id} key={id}>{name}</SelectItem>)}
            </Select>
          </FormField> : null}
          <Button type="submit" size="sm" className="min-h-10" disabled={pending || !body.trim()}>{t(pending ? "saving" : "profile.submitReview")}</Button>
        </form>
      </div>
    </div>
    {!pending && state !== dismissed && (state.saved || state.error) ? <div className="mt-2"><FormResult state={state} /></div> : null}
    {children}
  </section>;
}

export function ContractorRatingForm({ contractorId, ownScores, studioAverages }: {
  contractorId: string; ownScores: ContractorScores | null; studioAverages: ContractorScores | null;
}) {
  const t = useTranslations("Contractors");
  const [state, dispatch, pending] = useActionState(saveContractorRating.bind(null, contractorId), {});
  const [dismissedResult, setDismissedResult] = useState<ContractorProfileActionState | null>(null);
  const storedKey = JSON.stringify([contractorId, ...CONTRACTOR_RATING_CRITERIA.map(criterion => ownScores?.[criterion] ?? null)]);
  return <div>
    <h3 className="text-sm font-semibold text-[var(--ui-text)]">{t("profile.editRating")}</h3>
    <RatingEditor key={storedKey} ownScores={ownScores} studioAverages={studioAverages} result={!pending && dismissedResult !== state ? state : null}
      onEdit={() => setDismissedResult(state)} dispatch={dispatch} pending={pending} />
  </div>;
}

function RatingEditor({ ownScores, studioAverages, result, onEdit, dispatch, pending }: {
  ownScores: ContractorScores | null;
  studioAverages: ContractorScores | null;
  result: ContractorProfileActionState | null;
  onEdit: () => void;
  dispatch: (values: FormData) => void;
  pending: boolean;
}) {
  const t = useTranslations("Contractors");
  const [draft, setDraft] = useState<Partial<ContractorScores>>(ownScores ?? {});
  const hasScore = CONTRACTOR_RATING_CRITERIA.some(criterion => draft[criterion] != null);
  const changed = CONTRACTOR_RATING_CRITERIA.some(criterion => (draft[criterion] ?? null) !== (ownScores?.[criterion] ?? null));
  const canSave = hasScore && changed;

  return <form aria-label={t("profile.editRating")} className="@container space-y-2" onSubmit={(event) => dispatchProfileForm(event, values => {
    if (!pending && (values.get("clear") === "1" ? ownScores !== null : canSave)) dispatch(values);
  })}>
    <div className="divide-y divide-[var(--ui-border-subtle)]">
      {CONTRACTOR_RATING_CRITERIA.map(criterion => <ContractorStarRating key={criterion} criterion={criterion}
        value={draft[criterion] ?? null} average={studioAverages?.[criterion] ?? null} disabled={pending} onChange={score => {
          setDraft(current => ({ ...current, [criterion]: score }));
          onEdit();
        }} />)}
    </div>
    {result ? <FormResult state={result} /> : null}
    <div className="flex flex-wrap items-center gap-2 border-t border-[var(--ui-border-subtle)] pt-3">
      <Button type="submit" size="sm" className="min-h-10" disabled={pending || !canSave}>{t(pending ? "saving" : "save")}</Button>
      {ownScores ? <Button type="submit" name="clear" value="1" variant="ghost" size="sm" className="min-h-10" disabled={pending}>{t("profile.clearRating")}</Button> : null}
    </div>
  </form>;
}

export function ContractorAdminActions({ contractorId, name, reason, recommended, canRecommend }: {
  contractorId: string; name: string; reason: string | null; recommended: boolean; canRecommend: boolean;
}) {
  const t = useTranslations("Contractors");
  const router = useRouter();
  const [state, dispatch, saving] = useActionState(saveContractorBlacklist.bind(null, contractorId), {});
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(task: () => Promise<{ error?: string }>, after?: () => void) {
    setBusy(true);
    setError("");
    try {
      const result = await task();
      if (result.error) setError(result.error);
      else after?.();
    } catch {
      setError(t("profile.saveError"));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <ContractorDisclosure
      title={<span className="inline-flex items-center gap-2"><Settings2 aria-hidden="true" className="size-4 text-[var(--ui-text-muted)]" />{t("profile.manage")}</span>}>
      <div className="space-y-4 border-t border-[var(--ui-border-subtle)] px-3 py-4">
        <form className="space-y-3" onSubmit={(event) => dispatchProfileForm(event, dispatch)}>
          <FormField label={t("profile.blacklistReason")}><AutoResizeTextarea key={reason} name="reason" rows={2} defaultValue={reason ?? ""} disabled={saving} /></FormField>
          <FormResult state={state} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" variant="outline" disabled={saving}>{t(reason ? "save" : "profile.blacklistSet")}</Button>
            {reason ? <Button type="submit" size="sm" variant="ghost" name="clear" value="1" disabled={saving}>{t("profile.blacklistClear")}</Button> : null}
          </div>
        </form>
        <div className="flex flex-wrap gap-2 border-t border-[var(--ui-border-subtle)] pt-3">
          {canRecommend ? <Button type="button" size="sm" variant="ghost" className="gap-2" disabled={busy}
            aria-pressed={recommended} onClick={() => void run(() => setContractorRecommendation(contractorId, !recommended))}>
            <Star aria-hidden="true" className="size-4 text-[var(--ui-warning-text)]" fill={recommended ? "currentColor" : "none"} />{t("recommendation.label")}
          </Button> : null}
          <Button type="button" size="sm" variant="ghost" className="gap-2 text-[var(--ui-danger-text)]" disabled={busy} onClick={() => { setError(""); setDeleting(true); }}>
            <Trash2 aria-hidden="true" className="size-4" />{t("delete")}
          </Button>
        </div>
        {error && !deleting ? <p role="alert" className="text-sm text-[var(--ui-danger-text)]">{error}</p> : null}
      </div>
    </ContractorDisclosure>
    <Dialog compact closeLabel={t("close")} closeDisabled={busy} title={t("deleteDialog.title")} description={t("deleteDialog.description", { name })}
      isOpen={deleting} onRequestClose={(why) => { if (!busy && why !== "outside") setDeleting(false); }}>
      <div className="space-y-4 p-4">
        <p className="text-sm text-[var(--ui-text-secondary)]">{t("deleteDialog.notice")}</p>
        {error ? <p role="alert" className="text-sm text-[var(--ui-danger-text)]">{error}</p> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => setDeleting(false)}>{t("cancel")}</Button>
          <Button type="button" disabled={busy} onClick={() => void run(() => deleteContractor(contractorId), () => router.replace("/contractors"))}>{t(busy ? "deleting" : "delete")}</Button>
        </div>
      </div>
    </Dialog>
  </>;
}

export function ContractorBlacklistBadge({ children }: { children: ReactNode }) {
  return <span className="inline-flex w-fit max-w-full items-center rounded-md bg-[var(--ui-danger-surface)] px-2 py-0.5 text-xs font-semibold text-[var(--ui-danger-text)] [overflow-wrap:anywhere]">{children}</span>;
}
