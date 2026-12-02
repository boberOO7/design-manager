"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { ChevronRight, X } from "lucide-react";
import { setContractorProjectLink } from "@/app/(app)/contractors/actions";
import { Button } from "@/components/ui/button";
import { Select, SelectItem } from "@/components/ui/select";

type Option = { id: string; name: string };
type LinkedRecord = Option & { href: string; canUnlink: boolean; blacklisted?: boolean };

export function ContractorProjectLinks({ projectId, linked, options = [], error: loadError }: {
  projectId?: string;
  linked: LinkedRecord[];
  options?: Option[];
  error: boolean;
}) {
  const t = useTranslations("Contractors.profile");
  const [error, setError] = useState("");
  const [pending, run] = useTransition();
  const available = options.filter(({ id }) => !linked.some((record) => record.id === id));

  function changeLink(id: string, next: boolean) {
    if (!projectId || !id || pending) return;
    setError("");
    run(async () => {
      const result = await setContractorProjectLink(projectId, id, next);
      if (result.error) setError(result.error);
    });
  }

  return <div className="space-y-3">
    {linked.length ? <ul className="divide-y divide-[var(--ui-border-subtle)]">
      {linked.map((record) => <li key={record.id} className="flex min-h-11 min-w-0 items-center gap-2">
        <div className="min-w-0 flex-1 py-2">
          <Link href={record.href} className="inline-flex max-w-full items-center gap-1.5 rounded-md px-1 py-1 text-sm font-medium transition-colors hover:bg-[var(--ui-surface-muted)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]"><span className="[overflow-wrap:anywhere]">{record.name}</span><ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-[var(--ui-text-muted)]" /></Link>
          {record.blacklisted ? <span className="ml-2 text-xs font-medium text-[var(--ui-danger-text)]">{t("blacklisted")}</span> : null}
        </div>
        {projectId && record.canUnlink ? <Button type="button" size="sm" variant="ghost" className="size-9 shrink-0 p-0" disabled={pending}
          aria-label={t("unlinkProject", { name: record.name })} onClick={() => changeLink(record.id, false)}><X aria-hidden="true" className="size-4" /></Button> : null}
      </li>)}
    </ul> : projectId && !available.length && !loadError ? <p className="text-sm text-[var(--ui-text-muted)]">{t("noProjectContractors")}</p> : null}
    {projectId && available.length > 0 && !loadError ? <Select disabled={pending} aria-busy={pending} aria-label={t("linkContractor")}
      placeholder={t("linkContractor")} searchPlaceholder={t("searchOptions")} value="" onValueChange={id => changeLink(id, true)}>
      {available.map(({ id, name }) => <SelectItem key={id} value={id}>{name}</SelectItem>)}
    </Select> : null}
    {loadError || error ? <p role="alert" className="text-sm text-[var(--ui-danger-text)]">{error || t("profileLoadError")}</p> : null}
  </div>;
}
