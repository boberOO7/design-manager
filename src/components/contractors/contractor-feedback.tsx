"use client";

import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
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

export function ContractorReviewForm({ contractorId, projects }: { contractorId: string; projects: { id: string; name: string }[] }) {
  const t = useTranslations("Contractors");
  const [state, dispatch, pending] = useActionState(addContractorReview.bind(null, contractorId), {});
  const [project, setProject] = useState("");
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.saved) form.current?.reset();
  }, [state]);
  return <ContractorDisclosure className="mt-4 border-t border-[var(--ui-border-subtle)]"
    title={<span className="inline-flex items-center gap-2"><MessageSquarePlus aria-hidden="true" className="size-4" />{t("profile.writeReview")}</span>}>
    <form ref={form} className="space-y-3 px-3 pb-3 pt-1" onReset={() => setProject("")} onSubmit={(event) => dispatchProfileForm(event, dispatch)}>
      <FormField label={t("profile.reviewBody")}><AutoResizeTextarea required rows={3} name="body" className="text-sm leading-relaxed" disabled={pending} /></FormField>
      {projects.length ? <FormField as="div" label={t("profile.reviewProject")}>
        <Select name="projectId" aria-label={t("profile.reviewProject")} value={project} onValueChange={setProject}
          searchPlaceholder={t("profile.searchOptions")} disabled={pending}>
          <SelectItem value="">{t("profile.unspecified")}</SelectItem>
          {projects.map(({ id, name }) => <SelectItem value={id} key={id}>{name}</SelectItem>)}
        </Select>
      </FormField> : null}
      <div className="flex flex-wrap items-center justify-end gap-3">
        <FormResult state={state} />
        <Button type="submit" size="sm" className="min-h-10" disabled={pending}>{t(pending ? "saving" : "profile.submitReview")}</Button>
      </div>
    </form>
  </ContractorDisclosure>;
}

export function ContractorRatingForm({ contractorId, ownScores }: { contractorId: string; ownScores: ContractorScores | null }) {
  const t = useTranslations("Contractors");
  const [state, dispatch, pending] = useActionState(saveContractorRating.bind(null, contractorId), {});
  const [dismissedResult, setDismissedResult] = useState<ContractorProfileActionState | null>(null);
  const [initiallyOpen] = useState(!ownScores);
  const storedKey = JSON.stringify([contractorId, ...CONTRACTOR_RATING_CRITERIA.map(criterion => ownScores?.[criterion] ?? null)]);
  return <ContractorDisclosure defaultOpen={initiallyOpen} className="mt-4 border-t border-[var(--ui-border-subtle)]"
    title={<span className="inline-flex items-center gap-2"><Star aria-hidden="true" className="size-4" />{t("profile.editRating")}</span>}>
    <RatingEditor key={storedKey} ownScores={ownScores} result={!pending && dismissedResult !== state ? state : null}
      onEdit={() => setDismissedResult(state)} dispatch={dispatch} pending={pending} />
  </ContractorDisclosure>;
}

function RatingEditor({ ownScores, result, onEdit, dispatch, pending }: {
  ownScores: ContractorScores | null;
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

  return <form className="@container space-y-3 px-3 pb-3" onSubmit={(event) => dispatchProfileForm(event, values => {
    if (!pending && (values.get("clear") === "1" ? ownScores !== null : canSave)) dispatch(values);
  })}>
    <div className="divide-y divide-[var(--ui-border-subtle)]">
      {CONTRACTOR_RATING_CRITERIA.map(criterion => <ContractorStarRating key={criterion} criterion={criterion}
        value={draft[criterion] ?? null} disabled={pending} onChange={score => {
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
