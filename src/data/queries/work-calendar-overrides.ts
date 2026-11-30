import "server-only";

import type { createClient } from "@/lib/supabase/server";
import type { StatisticsCalendarEvent } from "@/lib/statistics-calendar";
import { loadAllRows } from "./all-rows";

/** Keep an excluded override from re-creating its parent work occurrence. */
export async function suppressExcludedCalendarOverrides<Event extends StatisticsCalendarEvent>(
  client: Awaited<ReturnType<typeof createClient>>,
  studioId: string,
  events: Event[],
): Promise<Event[]> {
  const parents = new Map(events.flatMap((event) => !event.series_id && event.recurrence_rule ? [[event.id, event]] : []));
  const ids = [...parents.keys()];
  const tombstones: Event[] = [];
  for (let index = 0; index < ids.length; index += 100) {
    const result = await loadAllRows((from, to) => client.from("calendar_events")
      .select("id,series_id,occurrence_start")
      .eq("studio_id", studioId).in("series_id", ids.slice(index, index + 100))
      .or("event_type.eq.interview,recruiting_cycle_id.not.is.null")
      .order("id").range(from, to));
    if (result.error || !result.data) throw new Error("Unable to verify calendar series overrides.", { cause: result.error });
    for (const row of result.data) {
      const parent = row.series_id ? parents.get(row.series_id) : undefined;
      if (!parent || !row.occurrence_start) continue;
      tombstones.push({ ...parent, id: row.id, series_id: row.series_id, occurrence_start: row.occurrence_start,
        recurrence_rule: null, cancelled_at: row.occurrence_start });
    }
  }
  return [...events, ...tombstones];
}
