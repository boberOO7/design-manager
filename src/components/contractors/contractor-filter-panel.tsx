"use client";

import * as Popover from "@radix-ui/react-popover";
import { SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

const wideQuery = "(min-width: 768px)";
function subscribeWidth(notify: () => void) {
  const media = window.matchMedia(wideQuery);
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
}
const isWide = () => window.matchMedia(wideQuery).matches;
const serverWidth = () => false;

export function ContractorFilterPanel({ children, activeCount, resultCount, onReset, triggerRef }: {
  children: ReactNode;
  activeCount: number;
  resultCount: number;
  onReset: () => void;
  triggerRef: RefObject<HTMLButtonElement | null>;
}) {
  const t = useTranslations("Contractors");
  const [open, setOpen] = useState(false);
  const desktop = useSyncExternalStore(subscribeWidth, isWide, serverWidth);
  const title = t("mobile.filters");
  const trigger = <Button ref={triggerRef} type="button" variant="outline" aria-label={title}
    aria-haspopup="dialog" aria-expanded={open} onClick={desktop ? undefined : () => setOpen(true)}
    className="h-11 gap-2 px-3 aria-expanded:bg-[var(--ui-surface-muted)]">
    <SlidersHorizontal className="size-4 shrink-0" aria-hidden="true" />
    <span className="hidden @min-[32rem]:inline">{t("mobile.filtersShort")}</span>
    {activeCount > 0 ? <span className="ui-numeric text-xs">{activeCount}</span> : null}
  </Button>;
  const footer = <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--ui-border)] px-3 py-1.5">
    {desktop ? <span role="status" className="ui-numeric text-xs text-[var(--ui-text-secondary)]">{t("filterResults", { count: resultCount })}</span> : null}
    <Button type="button" size="compact" variant="ghost" disabled={!activeCount} onClick={onReset}>{t("profile.clearFilters")}</Button>
    {desktop ? null : <Button type="button" size="compact" onClick={() => setOpen(false)}>{t("mobile.showResults", { count: resultCount })}</Button>}
  </div>;

  if (!desktop) return <>
    {trigger}
    <Dialog compact className="h-auto sm:max-w-[36rem]" isOpen={open} returnFocusRef={triggerRef} onRequestClose={() => setOpen(false)} closeLabel={t("close")} title={title}>
      {children}{footer}
    </Dialog>
  </>;

  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger asChild>{trigger}</Popover.Trigger>
    <Popover.Portal>
      <Popover.Content aria-label={title} align="start" sideOffset={6} collisionPadding={12}
        className="z-50 flex max-h-[var(--radix-popover-content-available-height)] w-[min(34rem,calc(100vw-1.5rem))] flex-col rounded-[var(--ui-radius-panel)] border border-[var(--ui-border-strong)] bg-[var(--ui-surface)] text-[var(--ui-text)] shadow-[var(--ui-shadow-popover)] motion-safe:data-[state=open]:animate-[checklist-picker-in_180ms_ease-out] motion-safe:data-[state=closed]:animate-[people-picker-out_160ms_ease-in]">
        <h2 className="px-4 pt-3 text-sm font-semibold">{title}</h2>
        {children}{footer}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
