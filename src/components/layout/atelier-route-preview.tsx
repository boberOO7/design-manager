"use client";

import type { ReactNode } from "react";
import { useLinkStatus } from "next/link";
import { createPortal } from "react-dom";
import { ContractorLoadingRows } from "@/components/contractors/contractor-loading-rows";
import { DashboardGrid } from "@/components/dashboard/dashboard-grid";
import { DashboardPlaceholderRows } from "@/components/dashboard/dashboard-placeholder-rows";
import { ProjectListBlueprint } from "@/components/projects/project-list-blueprint";
import { ListToolbarPlaceholder } from "@/components/shared/list-toolbar-placeholder";
import type { NavigationItem } from "@/constants/navigation";

function PreviewSection({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={className}>
    <div data-ui-panel className="overflow-hidden rounded-[var(--ui-radius-panel)] bg-[var(--at-surface)]">
      <div className="flex h-[54px] items-center px-1"><span className="instaload-mark h-3 w-36" /></div>
      <div className={className === "dashboard-workload" ? "-mx-4" : "-mx-3"}>{children}</div>
    </div>
  </section>;
}

function DashboardPreview({ admin }: { admin: boolean }) {
  const metrics = Array.from({ length: 6 }, (_, i) => (
    <div key={i} className="dashboard-metric-cell">
      <span className="instaload-mark h-3 w-2/3" />
      <span className="instaload-mark mt-auto h-5 w-14" />
    </div>
  ));
  return <div data-dashboard-shell="preview">
    <div className="dashboard-metric-panel rounded-[var(--ui-radius-panel)] bg-[var(--at-surface)]">
      {admin ? <>
        <div className="dashboard-counts">{metrics.slice(0, 4)}</div>
        <div className="dashboard-finance-metrics">{metrics.slice(4)}</div>
      </> : metrics}
    </div>
    <DashboardGrid
      employee={!admin}
      attention={<PreviewSection className="dashboard-attention"><DashboardPlaceholderRows kind="attention" rows={4} /></PreviewSection>}
      work={admin
        ? <PreviewSection className="dashboard-workload"><DashboardPlaceholderRows kind="workload" rows={10} header={<div className="dashboard-workload-header" />} /></PreviewSection>
        : <PreviewSection><DashboardPlaceholderRows kind="tasks" /></PreviewSection>}
      upcoming={<PreviewSection className="dashboard-upcoming"><DashboardPlaceholderRows rows={6} /></PreviewSection>}
      projects={<PreviewSection className="dashboard-projects"><DashboardPlaceholderRows kind="projects" rows={6} /></PreviewSection>}
    >
      {admin && <PreviewSection><DashboardPlaceholderRows kind="tasks" rows={5} /></PreviewSection>}
    </DashboardGrid>
  </div>;
}

const panel = "overflow-hidden rounded-[var(--ui-radius-panel)] bg-[var(--at-surface)]";

function PreviewRows({ rows, height = 66 }: { rows: number; height?: number }) {
  return Array.from({ length: rows }, (_, i) => (
    <div key={i} className="flex items-center gap-4 border-b border-[var(--at-line)] px-5 last:border-none" style={{ height }}>
      <div className="grid grow gap-2">
        <span className="instaload-mark h-3 w-1/3" />
        <span className="instaload-mark h-2 w-1/2" />
      </div>
      <span className="instaload-mark h-3 w-16" />
    </div>
  ));
}

function AdminPreview() {
  const title = <div className="flex h-[22px] items-center"><span className="instaload-mark h-3.5 w-44" /></div>;
  return <>
    <div className="mb-[var(--at-gap)] flex h-5 items-center"><span className="instaload-mark h-2.5 w-80" /></div>
    <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-6">
      <div className="space-y-4">
        {title}
        <div className={panel}><PreviewRows rows={2} height={74} /></div>
        <div className={panel}><PreviewRows rows={8} /></div>
      </div>
      <div className="space-y-4">
        {title}
        <div className={panel}><PreviewRows rows={2} height={78} /></div>
        <div className={panel}>
          <PreviewRows rows={1} />
          <div className="grid gap-6 p-5">
            {Array.from({ length: 4 }, (_, i) => <div key={i} className="grid gap-2">
              <span className="instaload-mark h-3 w-1/3" />
              <span className="instaload-mark h-10 rounded-lg" />
            </div>)}
          </div>
        </div>
      </div>
    </div>
  </>;
}

// Keep every sidebar destination local and free of route code, data and translation bundles.
function preview(href: NavigationItem["href"], admin: boolean): ReactNode {
  const intro = <div className="flex h-[var(--at-list-intro)] items-center"><span className="instaload-mark h-2.5 w-80 max-w-full" /></div>;
  const bar = <div className="flex h-10 items-center justify-between"><span className="instaload-mark h-9 w-60 rounded-lg" /><span className="instaload-mark h-9 w-36 rounded-lg" /></div>;
  switch (href) {
    case "/admin":
      return <AdminPreview />;
    case "/calendar":
      return <div className="grid h-full grid-rows-[40px_1fr] gap-4">
        <div className="flex justify-end"><span className="instaload-mark h-9 w-64 rounded-lg" /></div>
        <div className={panel}>
          <div className="flex flex-wrap justify-between gap-x-4 gap-y-2.5 px-4 py-3.5">
            <span className="instaload-mark h-10 w-96 rounded-lg" />
            <span className="instaload-mark h-10 w-[56rem] max-w-full rounded-lg" />
          </div>
          <div className="grid h-full grid-cols-7 divide-x divide-[var(--at-line)] border-t border-[var(--at-line)] pl-14">
            {Array.from({ length: 7 }, (_, i) => <div key={i} className="flex flex-col items-center gap-1">
              <div className="flex h-14 w-full items-center justify-center border-b border-[var(--at-line)]">
                <span className="instaload-mark h-3 w-16" />
              </div>
              {i % 3 !== 0 && <span className="instaload-mark h-5 w-11/12" />}
              {i === 2 && <span className="instaload-mark h-5 w-11/12" />}
            </div>)}
          </div>
        </div>
      </div>;
    case "/office":
    case "/finance":
    case "/statistics":
      return <div className="grid gap-[var(--at-gap)]">
        {href === "/office" && intro}
        {bar}
        {href === "/office" ? <div className="flex h-14 items-center"><span className="instaload-mark h-4 w-52" /></div> : bar}
        <div className={panel + " flex divide-x divide-[var(--at-line)]"}>
          {Array.from({ length: href === "/office" && !admin ? 3 : 4 }, (_, i) => <div key={i} className="grid flex-1 gap-4 p-5">
            <span className="instaload-mark h-3 w-1/2" />
            <span className="instaload-mark h-6 w-16" />
          </div>)}
        </div>
        <div className={panel}><PreviewRows rows={7} height={58} /></div>
      </div>;
    case "/crm":
      return <div className="grid gap-[var(--at-gap)]">
        {bar}<ListToolbarPlaceholder kind="crm" />
        <div className={panel}><div data-list-heading /><PreviewRows rows={4} height={84} /></div>
      </div>;
    case "/leaderboard":
      return <div className="grid items-start gap-[var(--at-gap)] min-[1650px]:grid-cols-[1fr_1.7fr]">
        <div className="col-span-full">{bar}</div>
        <div className={panel}><PreviewRows rows={2} height={150} /></div>
        <div className={panel}><PreviewRows rows={10} height={68} /></div>
      </div>;
    case "/archive":
      return <div className="grid grid-cols-2 gap-4">
        <div className="col-span-full">{intro}</div>
        {Array.from({ length: 8 }, (_, i) => <div key={i} className={panel}><PreviewRows rows={1} height={128} /></div>)}
      </div>;
    case "/dashboard":
      return <DashboardPreview admin={admin} />;
    case "/projects":
      return <div data-project-list-page="loading">{intro}<ListToolbarPlaceholder kind="projects" /><ProjectListBlueprint /></div>;
    case "/contractors":
      return <ContractorLoadingRows directory rows={8} />;
    case "/my-tasks":
      return <div data-task-results>{intro}<ListToolbarPlaceholder kind="tasks" /><div data-inbox-list>
        <div data-list-heading />
        {Array.from({ length: 10 }, (_, i) => <div key={i} className="flex h-14 items-center justify-between px-4">
          <span className="instaload-mark h-3 w-1/3" />
          <span className="instaload-mark h-2 w-1/6" />
        </div>)}
      </div></div>;
    case "/team":
      return <div data-team-page>
        {intro}
        <div className="col-span-full">
          <div className="mb-4 flex h-[46px] flex-col justify-center gap-2">
            <span className="instaload-mark h-3 w-36" />
            <span className="instaload-mark h-2 w-24" />
          </div>
          <div data-member-directory>
            {Array.from({ length: 12 }, (_, i) => <div key={i} data-preview-member>
              <span className="instaload-mark" />
              <span className="instaload-mark mt-4 h-4 w-2/3" />
              <span className="instaload-mark mt-2 h-3 w-1/3" />
              <span className="instaload-mark mt-5 h-2 w-1/2" />
            </div>)}
          </div>
        </div>
      </div>;
    default:
      return href satisfies never;
  }
}

export function AtelierRoutePreview({ admin, href, label }: { admin: boolean; href: NavigationItem["href"]; label: string }) {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  const canvas = document.querySelector("[data-app-canvas]");
  const heading = document.querySelector("[data-atelier-heading]");
  const content = preview(href, admin);
  return <>
    <span data-link-pending hidden />
    {content && canvas && createPortal(<div data-route-preview={href} inert aria-hidden="true">{content}</div>, canvas)}
    {content && heading && createPortal(<span data-pending-heading>{label}</span>, heading)}
  </>;
}
