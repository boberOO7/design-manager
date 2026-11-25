"use client";

import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";

/** Keep the desktop content and mobile disclosure in one accessible subtree. */
export function ReportDetails({ title, children, className = "" }: { title?: string; children: ReactNode; className?: string }) {
  const t = useTranslations("Finance.management");
  const [open, setOpen] = useState(false);
  const id = useId();
  return <div className={className}>
    <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}
      className="flex min-h-11 w-full items-center gap-2 rounded text-left text-sm font-medium text-[var(--ui-text-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)] sm:hidden">
      <ChevronDown aria-hidden="true" className={`size-4 shrink-0 transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />{title ?? t("methodologyDetails")}
    </button>
    <div id={id} className={`grid transition-[grid-template-rows,visibility] duration-200 ease-out motion-reduce:transition-none sm:visible sm:block ${open ? "visible grid-rows-[1fr]" : "invisible grid-rows-[0fr]"}`}>
      <div className="min-h-0 overflow-hidden sm:overflow-visible">{children}</div>
    </div>
  </div>;
}
