"use client";

import { LockKeyhole, Pencil } from "lucide-react";
import { startTransition, useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { savePrivateContractorTerms } from "@/app/(app)/contractors/actions";
import { ContractorDisclosure } from "./contractor-disclosure";
import { ContractorFormDialog } from "./contractor-form";
import { Button } from "@/components/ui/button";
import { AutoResizeTextarea } from "@/components/ui/auto-resize-textarea";
import { FormField } from "@/components/ui/form-field";
import type { Contractor, ContractorCategory } from "@/data/queries/contractors";

export function EditContractorProfile({ contractor, categories, countryUsage, isAdmin }: {
  contractor: Contractor; categories: ContractorCategory[]; countryUsage: Record<string, number>; isAdmin: boolean;
}) {
  const t = useTranslations("Contractors");
  const [open, setOpen] = useState(false);
  return <>
    <Button type="button" variant="outline" className="gap-2" onClick={() => setOpen(true)}>
      <Pencil aria-hidden="true" className="size-4" />{t("edit")}
    </Button>
    {open ? <ContractorFormDialog countryUsage={countryUsage} mode="edit" isOpen contractor={contractor} categories={categories} isAdmin={isAdmin}
      onClose={() => setOpen(false)} onSuccess={() => setOpen(false)} /> : null}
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
        <AutoResizeTextarea name={field} rows={2} defaultValue={terms?.[field] ?? ""} disabled={pending} />
      </FormField>)}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm text-[var(--ui-danger-text)]" role={state.error ? "alert" : undefined}>{state.error}</span>
        {state.saved ? <span role="status" className="text-sm text-[var(--ui-success-text)]">{t("profile.savedMessage")}</span> : null}
        <Button type="submit" variant="outline" className="ml-auto" disabled={pending}>{t(pending ? "saving" : "save")}</Button>
      </div>
    </form>
  </ContractorDisclosure>;
}
