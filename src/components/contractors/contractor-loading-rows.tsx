import { useTranslations } from "next-intl";

export function ContractorLoadingRows({ rows }: { rows: number }) {
  const t = useTranslations("Common");
  return <div role="status" className="instaload-blueprint divide-y divide-[var(--ui-border-subtle)] rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)] bg-[var(--ui-surface)]">
    <span className="sr-only">{t("loading")}</span>
    {Array.from({ length: rows }, (_, index) => <div key={index} aria-hidden="true" className="grid h-11 grid-cols-[1fr_0.6fr] items-center gap-6 px-4 sm:grid-cols-[1fr_1fr_0.6fr_1fr]">
      <span className="instaload-mark h-2.5 w-2/3" />
      <span className="instaload-mark h-2.5 w-1/2" />
      <span className="instaload-mark hidden h-2.5 w-1/2 sm:block" />
      <span className="instaload-mark hidden h-2.5 w-2/3 sm:block" />
    </div>)}
  </div>;
}
