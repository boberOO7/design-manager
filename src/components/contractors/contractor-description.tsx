"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import styles from "./contractor-disclosure.module.css";

export function ContractorDescription({ text }: { text: string }) {
  const t = useTranslations("Contractors.profile");
  const id = useId();
  const paragraph = useRef<HTMLParagraphElement>(null);
  const [long, setLong] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const element = paragraph.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      setLong(element.offsetHeight > 6 * parseFloat(getComputedStyle(element).lineHeight));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return <div>
    <div id={id} className={styles.description} data-long={long} data-expanded={expanded}>
      <p ref={paragraph} className="max-w-[70ch] whitespace-pre-wrap text-sm leading-6 text-[var(--ui-text-secondary)] [overflow-wrap:anywhere]">{text}</p>
    </div>
    {long ? <Button type="button" variant="ghost" size="sm" className="mt-1 -ml-2 min-h-10 gap-1.5 sm:hidden"
      aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(!expanded)}>
      {t(expanded ? "hideDescription" : "showDescription")}
      <ChevronDown aria-hidden="true" className={cn("size-3.5 transition-transform motion-reduce:transition-none", expanded && "rotate-180")} />
    </Button> : null}
  </div>;
}
