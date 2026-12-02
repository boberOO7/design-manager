import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import styles from "./contractor-disclosure.module.css";

export function ContractorDisclosure({ title, children, className, defaultOpen }: {
  title: ReactNode;
  children: ReactNode;
  className?: string;
  defaultOpen?: boolean;
}) {
  return <details open={defaultOpen} className={cn(styles.disclosure, "min-w-0", className)}>
    <summary tabIndex={0} className="flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-[var(--ui-radius-control)] px-3 py-2 text-sm font-semibold transition-colors hover:bg-[var(--ui-surface-muted)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ui-focus)] [&::-webkit-details-marker]:hidden">
      <span className="min-w-0 flex-1">{title}</span>
      <ChevronDown aria-hidden="true" className={cn(styles.chevron, "size-4 shrink-0 text-[var(--ui-text-muted)]")} />
    </summary>
    {children}
  </details>;
}
