"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Select, SelectItem } from "@/components/ui/select";
import { TASK_CHOICE_MAX_QUERY_LENGTH, TASK_CHOICE_PAGE_SIZE } from "@/lib/task-choice-search";

type ChoicePage<T> = { choices: T[]; hasMore: boolean; nextCursor?: string | null };
type PageRequest = { query: string; offset: number; cursor?: string };
type LoadedChoices<T> = { endpoint: string; request: PageRequest; page: ChoicePage<T> };
const firstPage: PageRequest = { query: "", offset: 0 };

export function TaskChoiceSelect<T>({ endpoint, parsePage, getKey, getLabel, onSelect, selected, fixedChoices = [], isAvailable, disabled, labels }: {
  endpoint: string;
  parsePage: (data: unknown) => ChoicePage<T>;
  getKey: (choice: T) => string;
  getLabel: (choice: T) => string;
  onSelect: (choice: T) => void;
  selected?: T;
  fixedChoices?: readonly T[];
  isAvailable?: (choice: T) => boolean;
  disabled?: boolean;
  labels: { choose: string; search: string; empty: string; loading: string; failed: string; retry: string; more: string };
}) {
  const [open, setOpen] = useState(false);
  const [request, setRequest] = useState(firstPage);
  const [loaded, setLoaded] = useState<LoadedChoices<T>>();
  const initialChoices = useRef<LoadedChoices<T>>(undefined);
  const [failed, setFailed] = useState<PageRequest>();
  const [slowRequest, setSlowRequest] = useState<PageRequest>();
  const currentPage = loaded?.endpoint === endpoint && loaded.request.query === request.query ? loaded.page : undefined;
  const loading = (!currentPage || loaded?.request !== request) && failed !== request;

  useEffect(() => {
    if (!open || disabled) return;
    const controller = new AbortController();
    const url = new URL(endpoint, window.location.origin);
    url.searchParams.set("q", request.query);
    if (request.cursor) url.searchParams.set("cursor", request.cursor);
    else url.searchParams.set("offset", String(request.offset));
    let feedbackTimer: number;
    async function loadPage() {
      feedbackTimer = window.setTimeout(() => setSlowRequest(request), 200);
      try {
        const response = await fetch(url, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Unable to load choices");
        const page = parsePage(await response.json());
        if (controller.signal.aborted) return;
        if (!request.query && !request.offset) initialChoices.current = { endpoint, request: firstPage, page };
        setLoaded(previous => ({ endpoint, request, page: {
          hasMore: page.hasMore,
          nextCursor: page.nextCursor,
          choices: request.offset && previous?.endpoint === endpoint && previous.request.query === request.query
            ? [...previous.page.choices, ...page.choices] : page.choices,
        } }));
      } catch {
        if (!controller.signal.aborted) {
          if (!request.query && !request.offset) {
            initialChoices.current = undefined;
            setLoaded(undefined);
          }
          setFailed(request);
        }
      } finally {
        window.clearTimeout(feedbackTimer);
      }
    }
    const debounce = request.query && !request.offset ? window.setTimeout(loadPage, 180) : undefined;
    if (debounce === undefined) void loadPage();
    return () => { window.clearTimeout(debounce); window.clearTimeout(feedbackTimer); controller.abort(); };
  }, [disabled, endpoint, open, parsePage, request]);

  const options = new Map<string, T>();
  for (const choice of [...(request.query ? [] : fixedChoices), ...(currentPage?.choices ?? [])]) {
    const key = getKey(choice);
    if (!options.has(key) && (!isAvailable || isAvailable(choice))) options.set(key, choice);
  }
  const error = failed === request;
  const showLoading = loading && slowRequest === request;
  const footer = error || currentPage?.hasMore ? <div className="shrink-0 border-t border-[var(--ui-border-subtle)] p-1">
    <Button type="button" size="sm" variant="ghost" className="w-full" aria-disabled={loading} onClick={() => {
      if (loading) return;
      setRequest(current => error ? { ...current } : { query: current.query,
        offset: current.offset + TASK_CHOICE_PAGE_SIZE, cursor: currentPage?.nextCursor ?? undefined });
    }}>{error ? labels.retry : showLoading ? labels.loading : labels.more}</Button>
  </div> : null;

  return <Select size="compact" data-task-choice-trigger="" popoverClassName="h-72 [&_[role=listbox]]:flex-1" aria-label={labels.choose} placeholder={labels.choose} searchPlaceholder={labels.search}
    searchEmptyMessage={!loading && !currentPage?.hasMore ? labels.empty : undefined} disabled={disabled} value={selected ? getKey(selected) : ""}
    displayValue={selected ? getLabel(selected) : undefined} onValueChange={key => {
      const choice = options.get(key);
      if (!disabled && choice) onSelect(choice);
    }} remoteSearch={{ maxLength: TASK_CHOICE_MAX_QUERY_LENGTH, onOpenChange(next) {
      setOpen(next);
      if (!next) {
        setRequest(firstPage); setLoaded(initialChoices.current); setFailed(undefined); setSlowRequest(undefined);
      }
    }, onQueryChange(query) {
      const trimmed = query.trim();
      setRequest(current => current.query === trimmed ? current : { query: trimmed, offset: 0 });
    }, status: error ? labels.failed : showLoading ? labels.loading : undefined, footer }}>
    {Array.from(options, ([key, choice]) => <SelectItem key={key} value={key}>{getLabel(choice)}</SelectItem>)}
  </Select>;
}
