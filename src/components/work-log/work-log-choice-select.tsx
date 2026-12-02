"use client";

import { useTranslations } from "next-intl";
import { TaskChoiceSelect } from "@/components/ui/task-choice-select";
import { workLogChoicePageSchema, workLogRowKey, type WorkLogRow } from "@/lib/work-log";

export function WorkLogChoiceSelect({ date, scope, selected, fixedChoices, excludedKeys, disabled, onSelect }: {
  date: string;
  scope: "personal" | "other" | "timeline";
  selected?: WorkLogRow;
  fixedChoices?: readonly WorkLogRow[];
  excludedKeys?: ReadonlySet<string>;
  disabled?: boolean;
  onSelect: (row: WorkLogRow) => void;
}) {
  const t = useTranslations("WorkLog");
  const common = useTranslations("Common");
  const params = new URLSearchParams({ mode: "choices", date, scope });
  return <TaskChoiceSelect key={scope} endpoint={`/api/work-log?${params}`} parsePage={workLogChoicePageSchema.parse}
    selected={selected} fixedChoices={fixedChoices} getKey={workLogRowKey} disabled={disabled} onSelect={onSelect}
    isAvailable={row => !excludedKeys?.has(workLogRowKey(row))} getLabel={row => {
      const reviewLabel = row.review_round_id ? `${t("reviewRound", { number: row.roundNumber ?? "?" })} · ` : "";
      const title = row.title ?? t("unavailableTask");
      return `${reviewLabel}${title}${row.projectName ? ` · ${row.projectName}` : ""}`;
    }}
    labels={{ choose: t(scope === "timeline" ? "timelineTask" : "chooseWork"), search: t("searchWork"),
      empty: t("noSearchResults"), loading: t("loading"), failed: t("workChoicesFailed"), retry: t("retry"), more: common("loadMore") }} />;
}
