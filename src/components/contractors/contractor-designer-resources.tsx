"use client";

import { Circle, CircleCheck, Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { updateContractorDesignerResources } from "@/app/(app)/contractors/actions";
import { Button } from "@/components/ui/button";
import { CONTRACTOR_DESIGNER_RESOURCES } from "@/lib/contractor-profile";

export function ContractorDesignerResources({ contractorId, resources }: { contractorId: string; resources: string[] }) {
  const t = useTranslations("Contractors");
  const titleId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const firstCheckbox = useRef<HTMLInputElement>(null);
  const restoreFocus = useRef(false);
  const [draft, setDraft] = useState<{ initial: string[]; checked: string[] } | null>(null);
  const [feedback, setFeedback] = useState<{ error?: string; saved?: boolean }>({});
  const [pending, startTransition] = useTransition();
  const editing = draft !== null;
  const changed = draft && CONTRACTOR_DESIGNER_RESOURCES.some(resource =>
    draft.initial.includes(resource) !== draft.checked.includes(resource));

  useEffect(() => {
    if (editing) firstCheckbox.current?.focus({ preventScroll: true });
    else if (restoreFocus.current) {
      restoreFocus.current = false;
      trigger.current?.focus({ preventScroll: true });
    }
  }, [editing]);

  function closeEditor() {
    restoreFocus.current = true;
    setDraft(null);
  }

  return <section aria-labelledby={titleId} className="min-w-0 p-4 sm:p-5">
    <div className="mb-2 flex min-h-9 items-center justify-between gap-2">
      <h2 id={titleId} className="text-base font-semibold">{t("profile.designerResources")}</h2>
      {!editing ? <Button ref={trigger} type="button" variant="ghost" size="compact"
        aria-label={t("profile.editDesignerResources")} title={t("profile.editDesignerResources")}
        className="size-11 shrink-0 p-0 sm:size-8" onClick={() => {
          setFeedback({});
          setDraft({ initial: resources, checked: resources });
        }}>
        <Pencil aria-hidden="true" className="size-4" />
      </Button> : null}
    </div>
    <form aria-busy={pending} onKeyDown={event => {
      if (event.key !== "Escape" || !editing || pending) return;
      event.preventDefault();
      setFeedback({});
      closeEditor();
    }} onSubmit={event => {
      event.preventDefault();
      if (!draft || !changed || pending) return;
      setFeedback({});
      startTransition(async () => {
        const result = await updateContractorDesignerResources(contractorId, draft.initial, draft.checked);
        setFeedback(result);
        if (result.saved) closeEditor();
      });
    }}>
      <ul className="divide-y divide-[var(--ui-border-subtle)]">
        {CONTRACTOR_DESIGNER_RESOURCES.map((resource, index) => {
          const available = (draft?.checked ?? resources).includes(resource);
          const Icon = available ? CircleCheck : Circle;
          const name = t(`profile.designerResourceKinds.${resource}`);
          return <li key={resource} className="flex min-h-9 flex-wrap items-center justify-between gap-x-3 text-sm">
            {editing ? <label className="flex min-h-11 cursor-pointer items-center gap-2 sm:min-h-9">
              <input ref={index === 0 ? firstCheckbox : undefined} type="checkbox" checked={available} disabled={pending}
                className="size-4 shrink-0 accent-[var(--ui-focus)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-focus)]"
                onChange={event => {
                  const checked = event.target.checked;
                  setDraft(current => current ? {
                    ...current,
                    checked: checked ? [...current.checked, resource] : current.checked.filter(item => item !== resource),
                  } : null);
                }} />
              {name}
            </label> : <span className="flex items-center gap-2">
              <Icon aria-hidden="true" className={`size-4 ${available ? "text-[var(--ui-success-text)]" : "text-[var(--ui-text-muted)]"}`} />
              {name}
            </span>}
            <span className={available ? "text-[var(--ui-success-text)]" : "text-[var(--ui-text-muted)]"}>
              {t(available ? "profile.onStudioDrive" : "profile.resourceUnmarked")}
            </span>
          </li>;
        })}
      </ul>
      {feedback.error ? <p role="alert" className="mt-2 text-sm text-[var(--ui-danger-text)]">{feedback.error}</p> : null}
      {feedback.saved ? <p role="status" className="sr-only">{t("profile.savedMessage")}</p> : null}
      {editing ? <div className="mt-2 flex flex-wrap justify-end gap-2 border-t border-[var(--ui-border-subtle)] pt-2">
        <Button type="button" variant="ghost" size="compact" disabled={pending} onClick={() => {
          setFeedback({});
          closeEditor();
        }}>{t("cancel")}</Button>
        <Button type="submit" size="compact" disabled={pending || !changed}>{t(pending ? "saving" : "save")}</Button>
      </div> : null}
    </form>
  </section>;
}
