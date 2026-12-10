import { ClipboardCheck, Clock3 } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ProjectWorkTime } from "@/data/queries/project-work-time";

export function ProjectWorkTimeSummary({
  minutes,
  ownTimeOnly,
  showTotal = false,
  className,
}: {
  minutes: ProjectWorkTime["total"];
  ownTimeOnly: boolean;
  showTotal?: boolean;
  className?: string;
}) {
  const t = useTranslations("ProjectWorkspace");
  const duration = (total: number) => {
    const hours = Math.floor(total / 60);
    const remainder = total % 60;
    const hourText = hours ? `${hours} ${t("hoursShort")}` : "";
    const minuteText = remainder || !hours ? `${remainder} ${t("minutesShort")}` : "";
    return [hourText, minuteText].filter(Boolean).join(" ");
  };
  const metrics = [
    { label: t(ownTimeOnly ? "workTime.ownWork" : "workTime.work"), icon: Clock3, value: minutes.taskMinutes, color: "text-[var(--ui-info-text)]" },
    { label: t(ownTimeOnly ? "workTime.ownReview" : "workTime.review"), icon: ClipboardCheck, value: minutes.reviewMinutes, color: "text-[var(--ui-success-text)]" },
  ];

  return <span className={className}>
    {showTotal ? <span className="mb-2 block text-xl leading-tight font-semibold tabular-nums">{duration(minutes.taskMinutes + minutes.reviewMinutes)}</span> : null}
    <span data-work-time-metrics className="flex flex-wrap gap-x-4 gap-y-1.5 sm:gap-x-5">
      {metrics.map(({ label, icon: Icon, value, color }) => <span key={label} className="inline-flex flex-col whitespace-nowrap sm:min-w-24">
        <span className="flex items-center gap-1.5 text-xs leading-4 font-normal text-[var(--ui-text-secondary)]"><Icon className="size-3 shrink-0" aria-hidden="true" />{label}</span>
        <span className={`text-base leading-5 tabular-nums ${value ? `font-semibold ${color}` : "font-medium text-[var(--ui-text-secondary)]"}`}>{duration(value)}</span>
      </span>)}
    </span>
  </span>;
}
