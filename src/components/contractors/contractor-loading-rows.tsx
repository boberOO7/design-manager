import { ListToolbarPlaceholder } from "@/components/shared/list-toolbar-placeholder";
import { useTranslations } from "next-intl";

export function ContractorLoadingRows({ rows, directory = false }: { rows: number; directory?: boolean }) {
  const t = useTranslations("Common");
  return <>
    {directory && <ListToolbarPlaceholder kind="contractors" />}
    <div data-contractor-loading={directory || undefined} role="status" className="instaload-blueprint divide-y divide-[var(--ui-border-subtle)] rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)] bg-[var(--ui-surface)]">
      <span className="sr-only">{t("loading")}</span>
      {directory && <div aria-hidden="true" data-list-heading className="hidden items-center gap-8 px-4">
        <span className="instaload-mark h-2 w-1/6" /><span className="instaload-mark h-2 w-1/6" />
      </div>}
      {Array.from({ length: rows }, (_, index) => <div key={index} aria-hidden="true" className="grid h-11 grid-cols-[1fr_0.6fr] items-center gap-6 px-4 sm:grid-cols-[1fr_1fr_0.6fr_1fr]">
        <span className="instaload-mark h-2.5 w-2/3" />
        <span className="instaload-mark h-2.5 w-1/2" />
        <span className="instaload-mark hidden h-2.5 w-1/2 sm:block" />
        <span className="instaload-mark hidden h-2.5 w-2/3 sm:block" />
      </div>)}
    </div>
  </>;
}
