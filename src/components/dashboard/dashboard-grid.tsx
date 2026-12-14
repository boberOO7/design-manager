"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { useInterfaceVersion } from "@/components/layout/interface-preference";

type DashboardGridProps = {
  attention: ReactNode;
  work: ReactNode;
  upcoming: ReactNode;
  projects: ReactNode;
  children: ReactNode;
  employee?: boolean;
};

const wideDashboard = "(min-width: 1240px)";

function subscribeToWidth(onChange: () => void) {
  const media = window.matchMedia(wideDashboard);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

export function DashboardGrid({ attention, work, upcoming, projects, children, employee }: DashboardGridProps) {
  // Keep keyboard order aligned with the single column on narrow screens.
  const wide = useSyncExternalStore(subscribeToWidth, () => window.matchMedia(wideDashboard).matches, () => false);
  const split = useInterfaceVersion() === "atelier" && !employee && wide;
  return <div data-dashboard-grid={employee ? undefined : split ? "columns" : "default"} className="grid items-start gap-4 xl:grid-cols-12">
    <div className="grid min-w-0 content-start gap-4 xl:col-span-7">
      {!split && attention}
      {work}
      {split && projects}
    </div>
    <aside className="grid min-w-0 content-start gap-4 xl:col-span-5">
      {split && attention}
      {upcoming}
      {!split && projects}
      {children}
    </aside>
  </div>;
}
