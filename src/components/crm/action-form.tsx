"use client";

import { startTransition, useActionState, useEffect, useRef, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import type { CrmActionState } from "@/lib/validation/crm";

type Action = (state: CrmActionState, formData: FormData) => Promise<CrmActionState>;

export function CrmActionForm({ action, cancelLabel, children, onCancel, onSuccess, submitClassName, submitLabel }: {
  action: Action;
  cancelLabel?: string;
  children: (state: CrmActionState) => React.ReactNode;
  onCancel?: () => void;
  onSuccess?: () => void;
  submitLabel: string;
  submitClassName?: string;
}) {
  const t = useTranslations("Crm");
  const [state, formAction, pending] = useActionState(action, {});
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.success) onSuccess?.();
  }, [onSuccess, state.success]);
  useEffect(() => {
    if (state.fieldErrors) formRef.current?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus();
  }, [state.fieldErrors]);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const values = new FormData(event.currentTarget);
    // Keep uncontrolled fields filled after a server validation error.
    startTransition(() => formAction(values));
  }

  return <form ref={formRef} onSubmit={submit} autoComplete="off" className="sm:contents max-sm:[&_input]:text-base max-sm:[&_textarea]:text-base" noValidate>
    <div className="grid min-w-0 gap-4">{children(state)}</div>
    {state.error ? <p role="alert" className="mt-4 text-sm text-[var(--ui-danger-text)]">{state.error}</p> : null}
    <div className="mt-6 flex justify-end gap-2 border-t border-[var(--ui-border)] pt-4 max-sm:sticky max-sm:-bottom-4 max-sm:z-10 max-sm:-mx-4 max-sm:-mb-4 max-sm:bg-[var(--ui-surface)] max-sm:px-4 max-sm:py-3 max-sm:[&>button]:min-h-11">
      {onCancel && cancelLabel ? <Button type="button" variant="outline" disabled={pending} onClick={onCancel}>{cancelLabel}</Button> : null}
      <Button type="submit" className={submitClassName} disabled={pending}>{pending ? t("saving") : submitLabel}</Button>
    </div>
  </form>;
}
