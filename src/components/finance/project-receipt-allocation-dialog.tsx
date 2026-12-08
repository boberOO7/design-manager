"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { AnimatedDisclosure } from "@/components/ui/animated-form-content";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { FormField, Input } from "@/components/ui/form-field";
import { Select, SelectItem } from "@/components/ui/select";
import { financeAmountText, financeAmountUnits, formatFinanceAmount, formatFinanceDecimal, type FinanceCurrency } from "@/lib/finance";
import { formatDateOnly } from "@/lib/utils";
import type { ProjectReceiptAllocationOptions, ProjectReceiptAllocationRow, ProjectReceiptDraft } from "@/lib/finance-project-receipts";
import { confirmProjectReceiptAllocation, getProjectReceiptAllocationOptions, previewProjectReceiptAllocation } from "@/app/(app)/finance/project-payments/receipt-actions";

type Props = {
  projectId: string;
  currencies: FinanceCurrency[];
  onClose: () => void;
  onSaved: () => void;
};

type Preview = { rows: ProjectReceiptAllocationRow[]; requestId: string };

export function ProjectReceiptAllocationDialog({ projectId, currencies, onClose, onSaved }: Props) {
  const t = useTranslations("Finance.projectWorkspace.receiptAllocation");
  const locale = useLocale();
  const [options, setOptions] = useState<ProjectReceiptAllocationOptions | null>(null);
  const [targetIds, setTargetIds] = useState<string[]>([]);
  const [drafts, setDrafts] = useState<ProjectReceiptDraft[]>([]);
  const [estimate, setEstimate] = useState<Preview | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const step = editing ? "edit" : estimate ? "preview" : "select";

  useEffect(() => {
    let active = true;
    getProjectReceiptAllocationOptions(projectId).then(result => {
      if (!active) return;
      setOptions(result);
      setLoaded(true);
    }).catch(() => {
      if (active) {
        setError(t("loadError"));
        setLoaded(true);
      }
    });
    return () => { active = false; };
  }, [projectId, t]);

  useEffect(() => {
    if (body.current) body.current.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
  }, [step]);

  const sources = options?.sources ?? [];
  const targets = options?.targets ?? [];
  const selected = targets.filter(target => targetIds.includes(target.id));
  const rows = estimate?.rows ?? [];
  const lastBySource = new Map(rows.map(row => [row.movementId, row]));
  const lastByTarget = new Map(rows.map(row => [row.itemId, row]));
  const money = (value: string, code: string) => {
    const currency = currencies.find(unit => unit.code === code);
    return currency ? formatFinanceAmount(value, currency, locale) : `${value} ${code}`;
  };
  const cash = currencies.flatMap(currency => {
    const receipts = sources.filter(source => source.currency === currency.code);
    if (!receipts.length) return [];
    const units = (value: string) => financeAmountUnits(value, currency.minor_units);
    let available = BigInt(0), remaining = BigInt(0);
    for (const source of receipts) {
      available += units(source.available);
      remaining += units(lastBySource.get(source.id)?.sourceAfter ?? source.available);
    }
    const format = (value: bigint) => formatFinanceAmount(financeAmountText(value, currency.minor_units), currency, locale);
    return [{ available: format(available), used: available > remaining ? format(available - remaining) : null, remaining: format(remaining) }];
  });

  const targetLabel = (target: ProjectReceiptAllocationOptions["targets"][number]) =>
    [target.orderName, target.description].filter(Boolean).join(" · ") || t("payment");
  const sourceLabel = (source: ProjectReceiptAllocationOptions["sources"][number]) =>
    [formatDateOnly(source.date, locale), source.description].filter(Boolean).join(" · ");
  const canPreview = loaded && !busy && selected.length > 0 && sources.length > 0;

  function addDraft() {
    const source = sources[0], target = selected[0];
    if (source && target) setDrafts(current => [...current, { movementId: source.id, itemId: target.id, amount: target.remaining }]);
  }

  function startEditing() {
    setError(null);
    setDrafts(rows.map(({ movementId, itemId, amount, fx }) => ({
      movementId, itemId, amount,
      ...(fx.source === "manual" ? { manualRate: fx.rate } : {}),
    })));
    if (!rows.length) addDraft();
    setEditing(true);
  }

  function changeDraft(index: number, patch: Partial<ProjectReceiptDraft>) {
    setError(null);
    setDrafts(current => current.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row));
  }

  function goBack() {
    setError(null);
    if (editing) setEditing(false);
    else setEstimate(null);
  }

  async function preview(nextDrafts?: ProjectReceiptDraft[]) {
    setBusy(true);
    setError(null);
    try {
      const result = await previewProjectReceiptAllocation(projectId, { targetIds, drafts: nextDrafts });
      if (result.status === "error") setError(result.message);
      else {
        setOptions(result.options);
        setEstimate({ rows: result.rows, requestId: result.requestId });
        setEditing(false);
      }
    } catch {
      setError(t("previewError"));
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!estimate) return;
    setBusy(true);
    setError(null);
    try {
      const result = await confirmProjectReceiptAllocation(projectId, estimate.requestId, estimate.rows);
      if (result.status === "success") onSaved();
      else {
        setError(result.message ?? t("saveError"));
        if (result.id === "stalePreview") {
          setEstimate(null);
          const fresh = await getProjectReceiptAllocationOptions(projectId);
          setOptions(fresh);
          setTargetIds(current => current.filter(id => fresh?.targets.some(target => target.id === id)));
        }
      }
    } catch {
      setError(t("saveError"));
    } finally {
      setBusy(false);
    }
  }

  return <Dialog isOpen closeDisabled={busy} onRequestClose={() => { if (!busy) onClose(); }} title={t("title")} closeLabel={t("close")} className="h-auto max-h-[calc(100dvh-1rem)] sm:max-w-[37rem]">
    <div ref={body} className="min-h-0 space-y-3 overflow-y-auto overscroll-contain px-4 py-3 sm:px-6 sm:py-4">
      {!loaded ? <p role="status" className="text-sm text-[var(--ui-text-secondary)]">{t("loading")}</p> : null}
      {loaded && !options?.sources.length && !error ? <p className="text-sm text-[var(--ui-text-secondary)]">{t("noSources")}</p> : null}
      {loaded && sources.length && step === "select" ? <>
        <AnimatedDisclosure title={<span className="flex min-w-0 flex-1 flex-wrap justify-between gap-x-3 gap-y-1">
          <span>{t("sources")}</span><strong className="ui-numeric text-[var(--ui-text)]">{cash.map(total => total.available).join(" · ")}</strong>
        </span>}>
          <ul className="divide-y divide-[var(--ui-border-subtle)] pb-2 text-sm">
            {sources.map(source => <li key={source.id} className="flex items-baseline justify-between gap-3 py-2">
              <span className="min-w-0 break-words text-[var(--ui-text-secondary)]">{sourceLabel(source)}</span>
              <strong className="ui-numeric shrink-0 font-medium">{money(source.available, source.currency)}</strong>
            </li>)}
          </ul>
        </AnimatedDisclosure>
        {targets.length ? <fieldset className="min-w-0" disabled={busy}>
          <legend className="mb-1 text-sm font-semibold">{t("targets")}</legend>
          <div className="divide-y divide-[var(--ui-border-subtle)]">
            {targets.map(target => <label key={target.id} className="flex min-h-11 cursor-pointer items-center gap-3 py-2 text-sm">
              <input type="checkbox" checked={targetIds.includes(target.id)} onChange={() => {
                setTargetIds(current => current.includes(target.id) ? current.filter(value => value !== target.id) : [...current, target.id]);
                setError(null);
              }} className="size-4 shrink-0 accent-[var(--ui-focus)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]"/>
              <span className="min-w-0 flex-1 break-words">
                <span className="block font-medium">{target.description || t("payment")}</span>
                {target.orderName || target.date ? <span className="block text-xs text-[var(--ui-text-muted)]">{[target.orderName, target.date ? formatDateOnly(target.date, locale) : null].filter(Boolean).join(" · ")}</span> : null}
              </span>
              <span className="ui-numeric shrink-0 font-semibold">{money(target.remaining, target.currency)}</span>
            </label>)}
          </div>
        </fieldset> : <p className="text-sm text-[var(--ui-text-secondary)]">{t("noTargets")}</p>}
      </> : null}

      {step === "preview" ? <>
        <h3 ref={heading} tabIndex={-1} className="text-sm font-semibold outline-none">{t("draft")}</h3>
        <ul className="divide-y divide-[var(--ui-border-subtle)]">
          {selected.map(target => {
            const final = lastByTarget.get(target.id);
            const digits = currencies.find(unit => unit.code === target.currency)?.minor_units ?? 2;
            const remaining = final?.itemAfter ?? target.remaining;
            const applied = financeAmountText(financeAmountUnits(target.remaining, digits) - financeAmountUnits(remaining, digits), digits);
            return <li key={target.id} className="flex items-baseline justify-between gap-3 py-2 text-sm">
              <span className="min-w-0 break-words">{targetLabel(target)}{Number(remaining) > 0 ?
                <span className="block text-xs text-[var(--ui-text-muted)]">{t("paymentLeft", { amount: money(remaining, target.currency) })}</span> : null}</span>
              <strong className="ui-numeric shrink-0 font-semibold">{money(applied, target.currency)}</strong>
            </li>;
          })}
        </ul>
        <dl className="grid grid-cols-2 gap-3 rounded-[var(--ui-radius-control)] bg-[var(--ui-surface-muted)] px-3 py-2.5 text-sm">
          <div><dt className="text-xs text-[var(--ui-text-secondary)]">{t("cashUsed")}</dt><dd className="ui-numeric mt-0.5 font-semibold">{cash.flatMap(total => total.used ? [total.used] : []).join(" · ")}</dd></div>
          <div><dt className="text-xs text-[var(--ui-text-secondary)]">{t("receiptRemaining")}</dt><dd className="ui-numeric mt-0.5 font-semibold">{cash.map(total => total.remaining).join(" · ")}</dd></div>
        </dl>
        <AnimatedDisclosure title={t("details")}>
          <ul className="space-y-2.5 pt-1">
            {rows.map((row, index) => {
              const source = sources.find(item => item.id === row.movementId);
              const target = targets.find(item => item.id === row.itemId);
              if (!source || !target) return null;
              const rate = formatFinanceDecimal(row.fx.rate, locale, { maximumFractionDigits: 10 });
              return <li key={index} className="overflow-hidden rounded-[var(--ui-radius-control)] border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-subtle)]">
                <div className="space-y-2.5 px-3 py-2.5 sm:px-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                    <h4 className="min-w-0 break-words text-sm font-semibold leading-snug">{targetLabel(target)}</h4>
                    <time dateTime={row.fx.effectiveDate} className="shrink-0 text-xs text-[var(--ui-text-secondary)]">{formatDateOnly(row.fx.effectiveDate, locale)}</time>
                    {source.description ? <p className="basis-full break-words text-xs text-[var(--ui-text-secondary)]">{source.description}</p> : null}
                  </div>
                  <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 sm:gap-3">
                    <dl className="min-w-0">
                      <dt className="text-xs text-[var(--ui-text-secondary)]">{t("fromReceipt")}</dt>
                      <dd className="ui-numeric break-words text-base font-semibold">{money(row.paymentAmount, source.currency)}</dd>
                    </dl>
                    <span className="flex size-7 items-center justify-center rounded-full bg-[var(--ui-surface-strong)] text-[var(--ui-text-secondary)]">
                      <ArrowRight aria-hidden="true" className="size-3.5"/>
                    </span>
                    <dl className="min-w-0 text-right">
                      <dt className="text-xs text-[var(--ui-text-secondary)]">{t("toPayment")}</dt>
                      <dd className="ui-numeric break-words text-base font-semibold">{money(row.amount, target.currency)}</dd>
                    </dl>
                  </div>
                  {row.fx.source !== "identity" ? <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs leading-5">
                    <span className="font-medium">{t(row.fx.source === "nbu" ? "nbuRate" : "manualRate")}</span>
                    <span className="ui-numeric text-[var(--ui-text-secondary)]">1 {source.currency} = {rate} {target.currency}</span>
                  </p> : null}
                </div>
                <dl className="grid grid-cols-2 gap-2 border-t border-[var(--ui-border-subtle)] bg-[var(--ui-surface-muted)] px-3 py-2 text-xs sm:px-4">
                  <div className="min-w-0">
                    <dt className="text-[var(--ui-text-secondary)]">{t("receiptBalance")}</dt>
                    <dd className="ui-numeric mt-0.5 break-words font-medium">{money(row.sourceAfter, source.currency)}</dd>
                  </div>
                  <div className="min-w-0 text-right">
                    <dt className="text-[var(--ui-text-secondary)]">{t("paymentBalance")}</dt>
                    <dd className="ui-numeric mt-0.5 break-words font-medium">{money(row.itemAfter, target.currency)}</dd>
                  </div>
                </dl>
              </li>;
            })}
          </ul>
        </AnimatedDisclosure>
      </> : null}

      {step === "edit" ? <>
        <h3 ref={heading} tabIndex={-1} className="text-sm font-semibold outline-none">{t("edit")}</h3>
        <div className="divide-y divide-[var(--ui-border-subtle)]">
          {drafts.map((draft, index) => {
            const source = sources.find(item => item.id === draft.movementId);
            const target = selected.find(item => item.id === draft.itemId);
            return <div key={index} className="space-y-2.5 py-3 first:pt-0">
              <div className="grid gap-2.5 sm:grid-cols-2">
                <FormField label={t("receipt")}><Select value={draft.movementId} disabled={busy} onValueChange={value => changeDraft(index, { movementId: value, manualRate: undefined })}>{sources.map(item => <SelectItem key={item.id} value={item.id}>{sourceLabel(item)} · {money(item.available, item.currency)}</SelectItem>)}</Select></FormField>
                <FormField label={t("payment")}><Select value={draft.itemId} disabled={busy} onValueChange={value => changeDraft(index, { itemId: value, manualRate: undefined })}>{selected.map(item => <SelectItem key={item.id} value={item.id}>{targetLabel(item)} · {money(item.remaining, item.currency)}</SelectItem>)}</Select></FormField>
                <FormField label={`${t("amountToApply")} · ${target?.currency ?? ""}`}><Input value={draft.amount} disabled={busy} inputMode="decimal" onChange={event => changeDraft(index, { amount: event.target.value })}/></FormField>
                {source && target && source.currency !== target.currency ? <FormField label={t("manualRate")}><Input value={draft.manualRate ?? ""} disabled={busy} inputMode="decimal" placeholder={t("historicalRate")} onChange={event => changeDraft(index, { manualRate: event.target.value || undefined })}/></FormField> : null}
              </div>
              <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setDrafts(current => current.filter((_, rowIndex) => rowIndex !== index))}>{t("removeLine")}</Button>
            </div>;
          })}
        </div>
        <Button type="button" size="sm" variant="outline" disabled={!canPreview} onClick={addDraft}>{t("addLine")}</Button>
      </> : null}
    </div>

    <div className="shrink-0 space-y-2 border-t border-[var(--ui-border-subtle)] px-4 py-3 sm:px-6">
      {error ? <p role="alert" className="text-sm text-[var(--ui-danger-text)]">{error}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        {step === "select" ? <>
          {error && canPreview ? <Button type="button" variant="ghost" onClick={startEditing}>{t("edit")}</Button> : null}
          <Button type="button" disabled={!canPreview} onClick={() => void preview()}>{busy ? t("preparing") : t("preview")}</Button>
        </> : <>
          <Button type="button" variant="ghost" disabled={busy} onClick={goBack}>{t("back")}</Button>
          {step === "edit" ? <Button type="button" disabled={!canPreview || !drafts.length} onClick={() => void preview(drafts)}>{busy ? t("preparing") : t("preview")}</Button> : <>
            <Button type="button" variant="outline" disabled={busy} onClick={startEditing}>{t("change")}</Button>
            <Button type="button" disabled={busy} onClick={() => void confirm()}>{busy ? t("saving") : t("confirm")}</Button>
          </>}
        </>}
      </div>
    </div>
  </Dialog>;
}
