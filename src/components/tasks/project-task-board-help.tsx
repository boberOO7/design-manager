"use client";

import * as Popover from "@radix-ui/react-popover";
import { ArrowBigUp, Command, Ellipsis, Info, Mouse, MoveHorizontal, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { cn } from "@/lib/utils";
import styles from "./project-task-board.module.css";

const helpButtonClass = "inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[var(--ui-radius-control)] text-[var(--ui-text-muted)] transition-colors duration-200 hover:bg-[var(--ui-surface-muted)] hover:text-[var(--ui-text)] active:bg-[var(--ui-surface-strong)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)] motion-reduce:transition-none sm:size-7";
const shortcutRowClass = "flex min-h-9 items-center justify-between gap-4";
const shortcutClass = "inline-flex shrink-0 items-center gap-1.5 text-xs font-normal text-[var(--ui-text-secondary)]";

export function ProjectTaskBoardHelp({ mobile, showDragHint }: { mobile: boolean; showDragHint: boolean }) {
  const t = useTranslations("Tasks.boardHelp");
  const common = useTranslations("Common");
  const titleId = useId();

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" aria-label={t("title")} className={cn(helpButtonClass, "data-[state=open]:bg-[var(--ui-surface-muted)] data-[state=open]:text-[var(--ui-text)]")}>
          <Info className="size-4" aria-hidden="true" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={6} collisionPadding={12} aria-labelledby={titleId} className={styles.boardHelp}>
          <div className="flex items-center justify-between gap-3 border-b border-[var(--ui-border)] px-4 py-2 sm:px-5 sm:py-3">
            <h3 id={titleId} className="text-lg leading-6 font-semibold tracking-tight text-[var(--ui-text)]">{t("title")}</h3>
            <Popover.Close asChild>
              <button type="button" aria-label={common("close")} className={helpButtonClass}>
                <X className="size-4" aria-hidden="true" />
              </button>
            </Popover.Close>
          </div>
          {mobile ? (
            <div className="space-y-2 px-4 py-3 text-sm leading-5 text-[var(--ui-text-secondary)]">
              <p>{t("tapCard")}</p>
              <p>{t.rich("tapMenu", {
                menu: (label) => <span className={cn(styles.boardHelpKey, "align-middle")}><Ellipsis className="size-3.5" aria-hidden="true" />{label}</span>,
              })}</p>
            </div>
          ) : (
            <>
              <ul className="space-y-0.5 px-5 py-2.5 text-[13px] leading-5 font-medium text-[var(--ui-text)]">
                <li>
                  <div className={shortcutRowClass}>
                    <span>{t("selectRange")}</span>
                    <span className={shortcutClass}>
                      <kbd className={styles.boardHelpKey}><ArrowBigUp className="size-3.5" aria-hidden="true" />Shift</kbd>
                      <span>+ {t("click")}</span>
                    </span>
                  </div>
                  <p className="-mt-0.5 mb-1 text-xs leading-5 font-normal text-[var(--ui-text-secondary)] italic">{t("rangeDetails")}</p>
                </li>
                <li className={shortcutRowClass}>
                  <span>{t("toggleCard")}</span>
                  <span className={shortcutClass}>
                    <kbd className={styles.boardHelpKey}>Ctrl</kbd>
                    <span>{t("or")}</span>
                    <kbd className={styles.boardHelpKey}><Command className="size-3" aria-hidden="true" />Cmd</kbd>
                    <span>+ {t("click")}</span>
                  </span>
                </li>
                <li className={shortcutRowClass}>
                  <span>{t("clearSelection")}</span>
                  <kbd className={styles.boardHelpKey}>Esc</kbd>
                </li>
                <li className={shortcutRowClass}>
                  <span>{t("cardActions")}</span>
                  <span className={shortcutClass}><Mouse className="size-3.5" aria-hidden="true" />{t("rightClick")}</span>
                </li>
              </ul>
              {showDragHint ? (
                <p className="flex items-start gap-2 border-t border-[var(--ui-border)] bg-[var(--ui-surface-muted)] px-5 py-3 text-xs leading-5 text-[var(--ui-text-secondary)]">
                  <MoveHorizontal className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>{t("moveCard")}</span>
                </p>
              ) : null}
            </>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
