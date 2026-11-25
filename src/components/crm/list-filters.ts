const leadFilters = ["q", "status", "attention"] as const;

export function crmLeadFilterQuery(get: (key: typeof leadFilters[number]) => string | null | undefined) {
  const params = new URLSearchParams();
  for (const key of leadFilters) {
    const value = get(key);
    if (value) params.set(key, value);
  }
  return params.size ? `?${params}` : "";
}

export function updateCrmListFilter(key: typeof leadFilters[number] | "position", value: string) {
  const url = new URL(window.location.href);
  if (value) url.searchParams.set(key, value);
  else url.searchParams.delete(key);
  window.history.replaceState(null, "", url);
}
