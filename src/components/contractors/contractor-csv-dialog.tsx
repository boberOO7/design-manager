"use client";

import { Download, FileUp } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState, useTransition, type RefObject } from "react";
import { importContractorsCsv } from "@/app/(app)/contractors/actions";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { contractorCsvMaxBytes, exportContractorCsv, type ContractorCsvResult } from "@/lib/contractor-csv";
import type { Contractor } from "@/data/queries/contractors";

function downloadContractorCsv(contents: string, name: string) {
  const url = URL.createObjectURL(new Blob([contents], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadContractors(contractors: readonly Contractor[]) {
  downloadContractorCsv(exportContractorCsv(contractors), "contractors.csv");
}

export function ContractorCsvDialog({ onClose, returnFocusRef }: {
  onClose: () => void;
  returnFocusRef: RefObject<HTMLButtonElement | null>;
}) {
  const t = useTranslations("Contractors");
  const fileInput = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [source, setSource] = useState("");
  const [result, setResult] = useState<ContractorCsvResult>({});
  const [pending, startTransition] = useTransition();
  const imported = result.imported !== undefined;
  const rows = result.rows ?? [];
  const ready = rows.filter(row => !row.issue).length;

  function preview(file: File) {
    setFileName(file.name);
    setResult({});
    setSource("");
    if (file.size > contractorCsvMaxBytes) {
      setResult({ error: "size" });
      return;
    }
    startTransition(async () => {
      try {
        const contents = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
        setSource(contents);
        setResult(await importContractorsCsv(contents));
      } catch (error) {
        setResult({ error: error instanceof TypeError ? "format" : "load" });
      }
    });
  }

  function commit() {
    if (!result.confirmation || pending) return;
    const confirmation = result.confirmation;
    startTransition(async () => {
      try {
        setResult(await importContractorsCsv(source, confirmation));
      } catch {
        setResult(current => ({ ...current, error: "save" }));
      }
    });
  }

  return <Dialog compact isOpen closeDisabled={pending} onRequestClose={() => { if (!pending) onClose(); }}
    returnFocusRef={returnFocusRef} closeLabel={t("close")} title={t("csv.import")} className="sm:max-w-xl">
    <div className="min-h-0 space-y-3 overflow-y-auto p-4" aria-busy={pending}>
      <p className="text-sm text-[var(--ui-text-secondary)]">{t("csv.instructions")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <input ref={fileInput} type="file" accept=".csv,text/csv" aria-label={t("csv.file")} hidden
          disabled={pending} onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) preview(file);
          }} />
        <Button type="button" size="compact" variant="outline" disabled={pending} onClick={() => fileInput.current?.click()}>
          <FileUp aria-hidden="true" className="size-4" />{t("csv.chooseFile")}
        </Button>
        <Button type="button" size="compact" variant="ghost" onClick={() => downloadContractorCsv(exportContractorCsv([]), "contractors-template.csv")}>
          <Download aria-hidden="true" className="size-4" />{t("csv.template")}
        </Button>
        {fileName ? <span title={fileName} className="min-w-0 basis-full truncate text-xs text-[var(--ui-text-muted)] sm:basis-auto">{fileName}</span> : null}
      </div>
      {pending ? <p role="status" className="text-sm text-[var(--ui-text-muted)]">{t("csv.processing")}</p>
        : imported ? <p role="status" className="text-sm font-medium text-[var(--ui-success-text)]">{t("csv.success", { count: result.imported ?? 0 })}</p> : null}
      {result.error ? <p role="alert" className="text-sm text-[var(--ui-danger-text)]">{t(`csv.errors.${result.error}`)}</p> : null}
      {rows.length ? <div className="min-w-0">
        {!imported ? <p className="mb-1.5 text-sm font-semibold">{t("csv.summary", { ready, skipped: rows.length - ready })}</p> : null}
        <ul className="max-h-60 divide-y divide-[var(--ui-border-subtle)] overflow-y-auto overscroll-contain rounded-[var(--ui-radius-control)] border border-[var(--ui-border)]">
          {rows.map(({ row, name, issue, details }) => <li key={row} className="px-2.5 py-2 text-sm [overflow-wrap:anywhere]">
            <span className="ui-numeric mr-2 text-xs text-[var(--ui-text-muted)]">{t("csv.row", { row })}</span>
            <span className="font-medium">{name}</span>
            <p className={issue ? "text-xs text-[var(--ui-warning-text)]" : "text-xs text-[var(--ui-success-text)]"}>
              {issue ? t(`csv.issues.${issue}`) : imported ? t("csv.added") : t("csv.ready")}
              {details?.length ? ` · ${details.join(", ")}` : null}
            </p>
          </li>)}
        </ul>
      </div> : null}
    </div>
    <div className="flex shrink-0 justify-end gap-2 border-t border-[var(--ui-border)] px-4 py-2">
      <Button type="button" size="compact" variant="ghost" disabled={pending} onClick={onClose}>{t("close")}</Button>
      {result.confirmation ? <Button type="button" size="compact" disabled={pending} onClick={commit}>
        <FileUp aria-hidden="true" className="size-4" />{t("csv.confirm", { count: ready })}
      </Button> : null}
    </div>
  </Dialog>;
}
