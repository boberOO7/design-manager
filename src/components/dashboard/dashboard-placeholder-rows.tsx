import type { ReactNode } from "react";
import { MAX_WORKLOAD_ROWS } from "@/lib/dashboard-workload-preference";

export function DashboardPlaceholderRows({ kind = "list", rows = 3, header }: { header?: ReactNode; kind?: "attention" | "workload" | "list" | "tasks" | "projects"; rows?: number }) {
  const marks = Array.from({ length: kind === "workload" ? MAX_WORKLOAD_ROWS : rows }, (_, index) => <div key={index} className={`blueprint-row blueprint-row--${kind}`}>
    <span className={`blueprint-mark shrink-0 ${kind === "tasks" ? "size-4 rounded" : "size-8 rounded-full"}`} />
    <span className="flex min-w-0 flex-1 flex-col gap-2"><span className={`blueprint-mark h-2.5 ${index % 3 === 0 ? "w-3/4" : index % 3 === 1 ? "w-1/2" : "w-2/3"}`} /><span className="blueprint-mark h-1.5 w-1/3" /></span>
    {kind === "workload" ? <span className="blueprint-workload-metrics">{Array.from({length:6},(_,i)=><span key={i} className="blueprint-mark h-3 w-7" />)}</span> : kind !== "attention" ? <span className="blueprint-mark h-2 w-12 shrink-0" /> : null}
  </div>);
  return <div aria-busy="true" className={`dashboard-blueprint blueprint-rows blueprint-rows--${kind}`}>
    <div aria-hidden="true" className={kind === "attention" ? (rows === 1 ? "grid" : "grid sm:grid-cols-2 xl:grid-cols-3") : kind === "tasks" ? "space-y-px" : "space-y-1"}>
      {header}
      {marks.slice(0, rows)}
      {marks.length > rows && <div className="hidden blueprint-workload-extra">{marks.slice(rows)}</div>}
    </div>
  </div>;
}
