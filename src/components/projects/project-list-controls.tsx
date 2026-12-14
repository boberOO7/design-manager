"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form-field";
import { Select, SelectItem } from "@/components/ui/select";
import { Drawer } from "@/components/ui/drawer";
import { listToolbarSearchClassName } from "@/components/shared/list-toolbar-search";
import { ArrowDown, ArrowUp, Search, SlidersHorizontal, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { getNextProjectListSort, getProjectListFilters, getProjectListHref, hasActiveProjectListFilters, PROJECT_LIST_DEFAULT_FILTERS, PROJECT_LIST_FILTER_KEYS, PROJECT_LIST_HEALTH_FILTERS, PROJECT_LIST_HEALTH_LABEL_KEYS, PROJECT_LIST_LIFECYCLE_FILTERS, PROJECT_LIST_LIFECYCLE_LABEL_KEYS, PROJECT_LIST_PRIORITY_FILTERS, PROJECT_LIST_PRIORITY_LABEL_KEYS, PROJECT_LIST_SORTS, PROJECT_LIST_SORT_LABEL_KEYS, type ProjectListFilters } from "@/lib/project-list-presentation";

export function updateProjectListFilters(filters: ProjectListFilters) {
  const params = new URLSearchParams(window.location.search);
  for (const key of PROJECT_LIST_FILTER_KEYS) params.delete(key);
  new URLSearchParams(getProjectListHref(filters).split("?")[1]).forEach((value, key) => params.set(key, value));
  window.history.replaceState(null, "", `/projects${params.size ? `?${params}` : ""}${window.location.hash}`);
}

export function resetProjectListFilters() {
  const params = new URLSearchParams(window.location.search);
  for (const key of PROJECT_LIST_FILTER_KEYS) params.delete(key);
  window.history.replaceState(null, "", `/projects${params.size ? `?${params}` : ""}${window.location.hash}`);
}

export function ProjectListControls({ action, secondaryAction, disabled = false, filters }: { action?: ReactNode; secondaryAction?: ReactNode; disabled?: boolean; filters: ProjectListFilters }) {
  const t = useTranslations("Projects");
  const calendar = useTranslations("Calendar");
  const priority = useTranslations("Priority");
  const common = useTranslations("Common");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filtersMounted, setFiltersMounted] = useState(false);
  const activeCount = Number(filters.lifecycle !== PROJECT_LIST_DEFAULT_FILTERS.lifecycle)
    + Number(filters.health !== PROJECT_LIST_DEFAULT_FILTERS.health)
    + Number(filters.priority !== PROJECT_LIST_DEFAULT_FILTERS.priority)
    + Number(filters.sort !== PROJECT_LIST_DEFAULT_FILTERS.sort || filters.direction !== PROJECT_LIST_DEFAULT_FILTERS.direction);
  const activeLabels = [
    t(PROJECT_LIST_LIFECYCLE_LABEL_KEYS[filters.lifecycle]),
    ...(filters.health !== "all" ? [t(PROJECT_LIST_HEALTH_LABEL_KEYS[filters.health])] : []),
    ...(filters.priority !== "all" ? [priority(PROJECT_LIST_PRIORITY_LABEL_KEYS[filters.priority])] : []),
  ];

  function update(key: keyof ProjectListFilters, value: string) {
    updateProjectListFilters(getProjectListFilters({ ...filters, [key]: value }));
  }

  function filterFields(mobile = false) {
    return <>
      <FilterSelect showLabel={mobile} label={t("lifecycle")} value={filters.lifecycle} options={PROJECT_LIST_LIFECYCLE_FILTERS} getOptionLabel={(option) => t(PROJECT_LIST_LIFECYCLE_LABEL_KEYS[option])} onChange={(value) => update("lifecycle", value)} />
      <FilterSelect showLabel={mobile} label={t("health")} value={filters.health} options={PROJECT_LIST_HEALTH_FILTERS} getOptionLabel={(option) => t(PROJECT_LIST_HEALTH_LABEL_KEYS[option])} onChange={(value) => update("health", value)} />
      <FilterSelect showLabel={mobile} label={t("priority")} value={filters.priority} options={PROJECT_LIST_PRIORITY_FILTERS} getOptionLabel={(option) => option === "all" ? t(PROJECT_LIST_PRIORITY_LABEL_KEYS[option]) : priority(PROJECT_LIST_PRIORITY_LABEL_KEYS[option])} onChange={(value) => update("priority", value)} />
    </>;
  }

  return <><div data-project-filters data-list-toolbar className="flex flex-wrap items-center gap-2 rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)] bg-[var(--ui-surface)] p-3 sm:gap-3 sm:p-4">
    <label className={`${listToolbarSearchClassName} basis-full flex-1 max-sm:max-w-none sm:basis-64 lg:max-w-sm`}>
      <span className="sr-only">{t("searchLabel")}</span>
      <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--ui-text-muted)]" />
      <Input disabled={disabled} value={filters.query} onChange={(event) => update("query", event.target.value)} className="pl-9" placeholder={t("searchPlaceholder")} type="search" />
    </label>
    <fieldset disabled={disabled} className="hidden min-w-0 sm:block"><legend className="sr-only">{calendar("filters")}</legend><div className="flex flex-wrap items-center gap-3">{filterFields()}</div></fieldset>
    {hasActiveProjectListFilters(filters) ? <Button disabled={disabled} type="button" variant="ghost" className="hidden sm:inline-flex" onClick={resetProjectListFilters}>{t("resetFilters")}</Button> : null}
    <Button disabled={disabled} type="button" variant="outline" aria-haspopup="dialog" aria-expanded={filtersOpen} onClick={() => { setFiltersMounted(true); setFiltersOpen(true); }} className="h-11 gap-2 px-3 sm:hidden">
      <SlidersHorizontal aria-hidden="true" className="size-4" />{calendar("filters")}{activeCount ? <span className="ui-numeric text-xs">{activeCount}</span> : null}
    </Button>
    {action || secondaryAction ? <div inert={disabled} className="ml-auto max-w-full"><div className="flex flex-wrap items-center justify-end gap-2"><div className="hidden sm:contents">{secondaryAction}</div>{action}</div></div> : (
      <div data-project-actions-placeholder aria-hidden="true" className="ml-auto hidden gap-2">
        <Button asChild variant="ghost" className="hidden min-h-11 gap-2 px-4 sm:inline-flex"><span><span className="size-4" />{t("projectTemplates")}</span></Button>
        <Button asChild className="min-h-11 gap-2 px-4"><span><span className="size-4" />{t("newProject")}</span></Button>
      </div>
    )}
    <div className="flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--ui-text-muted)] sm:hidden" aria-live="polite">
      {activeLabels.map((label, index) => <span key={index} className="max-w-full break-words">{label}</span>)}
      <span className="inline-flex items-center gap-1">{t(PROJECT_LIST_SORT_LABEL_KEYS[filters.sort])}{filters.direction === "asc" ? <ArrowUp aria-hidden="true" className="size-3" /> : <ArrowDown aria-hidden="true" className="size-3" />}<span className="sr-only">{common(filters.direction === "asc" ? "sortedAscending" : "sortedDescending")}</span></span>
    </div>
  </div>
    {filtersMounted ? <Drawer isOpen={filtersOpen} onClose={() => setFiltersOpen(false)} onExited={() => setFiltersMounted(false)} title={calendar("filters")} className="duration-200">
      <header className="flex items-center justify-between gap-2 border-b border-[var(--ui-border)] p-4">
        <h3 className="font-semibold">{calendar("filters")}</h3><Button type="button" variant="ghost" aria-label={common("close")} className="size-11 shrink-0 p-0" onClick={() => setFiltersOpen(false)}><X className="size-4" aria-hidden="true" /></Button>
      </header>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
        <fieldset disabled={disabled} className="grid min-w-0 gap-4"><legend className="sr-only">{calendar("filters")}</legend>{filterFields(true)}</fieldset>
        <div className="space-y-2 border-t border-[var(--ui-border)] pt-4">
          <p className="text-sm font-medium text-[var(--ui-text-secondary)]">{t("sortBy")}</p>
          <div className="flex min-w-0 gap-2">
            <Select aria-label={t("sortProjects")} value={filters.sort} onValueChange={(value) => { const sort = PROJECT_LIST_SORTS.find((sort) => sort === value); if (sort && sort !== filters.sort) updateProjectListFilters(getNextProjectListSort(filters, sort)); }}>
              {PROJECT_LIST_SORTS.map((sort) => <SelectItem key={sort} value={sort}>{t(PROJECT_LIST_SORT_LABEL_KEYS[sort])}</SelectItem>)}
            </Select>
            <Button type="button" variant="outline" className="size-11 shrink-0 p-0" aria-label={common(filters.direction === "asc" ? "sortDescending" : "sortAscending")} aria-description={common(filters.direction === "asc" ? "sortedAscending" : "sortedDescending")} onClick={() => update("direction", filters.direction === "asc" ? "desc" : "asc")}>
              {filters.direction === "asc" ? <ArrowUp aria-hidden="true" className="size-4" /> : <ArrowDown aria-hidden="true" className="size-4" />}
            </Button>
          </div>
        </div>
        {secondaryAction ? <div className="border-t border-[var(--ui-border)] pt-4">{secondaryAction}</div> : null}
      </div>
      <footer className="space-y-2 border-t border-[var(--ui-border)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {hasActiveProjectListFilters(filters) ? <Button type="button" variant="ghost" className="min-h-11 w-full" onClick={resetProjectListFilters}>{t("resetFilters")}</Button> : null}
        <Button type="button" className="min-h-11 w-full" onClick={() => setFiltersOpen(false)}>{common("close")}</Button>
      </footer>
    </Drawer> : null}
  </>;
}

function FilterSelect<T extends string>({ getOptionLabel, label, onChange, options, showLabel = false, value }: { getOptionLabel: (option: T) => string; label: string; onChange: (value: string) => void; options: readonly T[]; showLabel?: boolean; value: T }) {
  return <label className="block max-w-full"><span className={showLabel ? "mb-1.5 block text-sm font-medium text-[var(--ui-text-secondary)]" : "sr-only"}>{label}</span><Select aria-label={label} value={value} width={showLabel ? "full" : "content"} onValueChange={onChange} className="font-medium">{options.map((option) => <SelectItem key={option} value={option}>{getOptionLabel(option)}</SelectItem>)}</Select></label>;
}
