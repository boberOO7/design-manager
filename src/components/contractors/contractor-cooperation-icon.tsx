import { CircleCheck, Clock } from "lucide-react";
import type { Contractor } from "@/data/queries/contractors";

export function ContractorCooperationIcon({ status, label }: { status: Contractor["cooperation_status"]; label?: string }) {
  const verified = status === "verified";
  const Icon = verified ? CircleCheck : Clock;
  const icon = <Icon aria-hidden="true" className={`${label ? "size-3" : "size-3.5"} ${verified ? "text-[var(--ui-success-text)]" : "text-[var(--ui-text-muted)]"}`} />;

  return label ? <span role="img" aria-label={label} title={label} className="shrink-0">{icon}</span> : icon;
}
