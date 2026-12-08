"use client";

import { LockKeyhole, Pencil } from "lucide-react";
import { startTransition, useActionState, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { getContractorEditOptions, savePrivateContractorTerms } from "@/app/(app)/contractors/actions";
import { ContractorDisclosure } from "./contractor-disclosure";
import { LazyContractorFormDialog } from "./lazy-contractor-form";
import { Button } from "@/components/ui/button";
import { AutoResizeTextarea } from "@/components/ui/auto-resize-textarea";
import { FormField } from "@/components/ui/form-field";
import type { Contractor } from "@/data/queries/contractors";

export function EditContractorProfile({ contractor, isAdmin }: { contractor: Contractor; isAdmin: boolean }) {
  const t = useTranslations("Contractors");
  const common = useTranslations("Common");
  const [options, setOptions] = useState<Awaited<ReturnType<typeof getContractorEditOptions>>>(null);
  const [loading, startLoading] = useTransition();
  const [loadError, setLoadError] = useState(false);

  function openEditor() {
    if (loading) return;
    setLoadError(false);
    startLoading(async () => {
      try {
        const result = await getContractorEditOptions();
        setOptions(result);
        setLoadError(!result);
      } catch {
        setLoadError(true);
      }
    });
  }

  return <>
    <Button type="button" size="compact" variant="ghost" className="shrink-0 gap-1.5 px-2.5" aria-disabled={loading} aria-busy={loading} onClick={openEditor}>
      <Pencil aria-hidden="true" className="size-3.5" />{loading ? common("loading") : t("edit")}
    </Button>
    {loadError ? <p role="alert" className="text-sm text-[var(--ui-danger-text)]">{t("profile.profileLoadError")}</p> : null}
    {options ? <LazyContractorFormDialog {...options} mode="edit" isOpen contractor={contractor} isAdmin={isAdmin}
      onClose={() => setOptions(null)} onSuccess={() => setOptions(null)} /> : null}
  </>;
}

const privateFields = ["terms", "discounts", "commissions"] as const;

export function ContractorPrivateTerms({ contractorId, terms }: {
  contractorId: string;
  terms: Record<(typeof privateFields)[number], string | null> | null;
}) {
  const t = useTranslations("Contractors");
  const [state, dispatch, pending] = useActionState(savePrivateContractorTerms.bind(null, contractorId), {});
  return <ContractorDisclosure title={<span className="flex items-center gap-2"><LockKeyhole aria-hidden="true" className="size-4 shrink-0 text-[var(--ui-text-muted)]" />{t("profile.privateTerms")}</span>}>
    <form className="space-y-3 px-3 pb-3 pt-1" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      startTransition(() => dispatch(data));
    }}>
      {privateFields.map((field) => <FormField key={field} label={t(`profile.${field}`)}>
        <AutoResizeTextarea name={field} rows={2} defaultValue={terms?.[field] ?? ""} placeholder={t(`profile.privateFieldHints.${field}`)} disabled={pending} />
      </FormField>)}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm text-[var(--ui-danger-text)]" role={state.error ? "alert" : undefined}>{state.error}</span>
        {state.saved ? <span role="status" className="text-sm text-[var(--ui-success-text)]">{t("profile.savedMessage")}</span> : null}
        <Button type="submit" variant="outline" className="ml-auto" disabled={pending}>{t(pending ? "saving" : "save")}</Button>
      </div>
    </form>
  </ContractorDisclosure>;
}
