import "server-only";

import type { createClient } from "@/lib/supabase/server";
import { occurrenceKey, type StatisticsCalendarEvent } from "@/lib/statistics-calendar";
import { loadAllRows } from "./all-rows";

/** Keep an override missing from a delegated work read from re-creating its parent occurrence. */
export async function suppressMissingWorkCalendarOverrides<Event extends StatisticsCalendarEvent>(
  client: Awaited<ReturnType<typeof createClient>>,
  studioId: string,
  events: Event[],
): Promise<Event[]> {
  const parents = new Map(events.flatMap((event) =>
    !event.series_id && event.recurrence_rule && !event.cancelled_at ? [[event.id, event]] : []));
  const ids = [...parents.keys()];
  const loadedKeys = new Set(events.flatMap((event) =>
    event.series_id && event.occurrence_start ? [occurrenceKey(event.series_id, event.occurrence_start)] : []));
  const tombstones: Event[] = [];
  for (let index = 0; index < ids.length; index += 100) {
    const seriesIds = ids.slice(index, index + 100);
    const result = await loadAllRows((from, to) => client.rpc("get_work_calendar_override_keys", {
      p_studio_id: studioId, p_series_ids: seriesIds,
    }, { get: true }).order("series_id").order("occurrence_start").range(from, to));
    if (result.error || !result.data) throw new Error("Unable to verify calendar series overrides.", { cause: result.error });
    for (const row of result.data) {
      const parent = parents.get(row.series_id);
      const key = occurrenceKey(row.series_id, row.occurrence_start);
      if (!parent || loadedKeys.has(key)) continue;
      tombstones.push({ ...parent, id: `suppressed:${key}`, series_id: row.series_id, occurrence_start: row.occurrence_start,
        recurrence_rule: null, cancelled_at: row.occurrence_start });
    }
  }
  return [...events, ...tombstones];
}
