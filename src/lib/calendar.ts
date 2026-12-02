import type { CalendarEventType, CalendarFilters, CalendarItem, CalendarTimeFormat, CalendarView, TimeOffRequestType, TimeOffStatus } from "@/types/calendar";

export const DEFAULT_CALENDAR_FILTERS: CalendarFilters = {
  events: true,
  projectDeadlines: true,
  taskDeadlines: false,
  loggedWork: true,
  plannedWork: true,
  ownTasks: true,
  otherTasks: true,
  timeOff: true,
  birthdays: true,
  teamAnniversaries: true,
  salaryPayments: true,
  studioDaysOff: true,
  projectId: "",
  personId: "",
  mine: false,
};

export const APPLICATION_TIME_ZONE = "Europe/Kyiv";

export function isKyivTimeZone(timeZone: string): boolean {
  return new Intl.DateTimeFormat("en", { timeZone }).resolvedOptions().timeZone
    === new Intl.DateTimeFormat("en", { timeZone: APPLICATION_TIME_ZONE }).resolvedOptions().timeZone;
}

export function normalizeCalendarTimeZone(value: unknown): string {
  if (typeof value !== "string") return APPLICATION_TIME_ZONE;
  try { new Intl.DateTimeFormat("en", { timeZone: value }); return value; }
  catch { return APPLICATION_TIME_ZONE; }
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function normalizeCalendarTimeFormat(value: unknown): CalendarTimeFormat {
  return value === "12h" ? "12h" : "24h";
}

export function parseDateOnly(value: string): Date {
  if (!DATE_ONLY.test(value)) throw new Error("Invalid date-only value");
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day, 12);
}

export function toDateOnly(value: Date): string {
  return [value.getFullYear(), String(value.getMonth() + 1).padStart(2, "0"), String(value.getDate()).padStart(2, "0")].join("-");
}

function zonedParts(value: Date, timeZone = APPLICATION_TIME_ZONE) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(value);
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour"), minute: get("minute"), second: get("second") };
}

export function instantToDateOnly(value: string, timeZone = APPLICATION_TIME_ZONE): string {
  const parts = zonedParts(new Date(value), timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

export function formatCalendarClockTime(hour: number, minute: number, timeFormat: CalendarTimeFormat = "24h"): string {
  if (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59) throw new Error("Invalid calendar clock time");
  if (timeFormat === "24h") return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  const period = hour < 12 ? "AM" : "PM";
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${period}`;
}

export function formatCalendarTime(value: string, timeFormat: CalendarTimeFormat = "24h", timeZone = APPLICATION_TIME_ZONE): string {
  const parts = zonedParts(new Date(value), timeZone);
  return formatCalendarClockTime(parts.hour, parts.minute, timeFormat);
}

export function formatCalendarWallTime(value: string, timeFormat: CalendarTimeFormat = "24h"): string {
  const match = /^(\d{2}):(\d{2})/.exec(value);
  if (!match) throw new Error("Invalid calendar wall time");
  return formatCalendarClockTime(Number(match[1]), Number(match[2]), timeFormat);
}

export function formatCalendarDateTime(value: string, locale = "en", timeFormat: CalendarTimeFormat = "24h", timeZone = APPLICATION_TIME_ZONE): string {
  const date = new Intl.DateTimeFormat(locale, { timeZone, month: "short", day: "numeric", year: "numeric" }).format(new Date(value));
  return `${date}, ${formatCalendarTime(value, timeFormat, timeZone)}`;
}

export function instantToWallInput(value: string, timeZone = APPLICATION_TIME_ZONE): string {
  const parts = zonedParts(new Date(value), timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}T${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
}

export function zonedWallTimeToIso(value: string, timeZone = APPLICATION_TIME_ZONE): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) throw new Error("Invalid local date and time");
  const [, year, month, day, hour, minute] = match.map(Number);
  const targetUtc = Date.UTC(year, month - 1, day, hour, minute);
  let guess = targetUtc;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const actual = zonedParts(new Date(guess), timeZone);
    const actualAsUtc = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, actual.second);
    guess = targetUtc - (actualAsUtc - guess);
  }
  const result = new Date(guess);
  const actual = zonedParts(result, timeZone);
  if (actual.year !== year || actual.month !== month || actual.day !== day || actual.hour !== hour || actual.minute !== minute) throw new Error("Local time does not exist in this timezone");
  return result.toISOString();
}

export function addCalendarDays(value: string, days: number): string {
  const date = parseDateOnly(value);
  date.setDate(date.getDate() + days);
  return toDateOnly(date);
}

export function startOfMondayWeek(value: string): string {
  const date = parseDateOnly(value);
  const day = date.getDay();
  date.setDate(date.getDate() - (day === 0 ? 6 : day - 1));
  return toDateOnly(date);
}

export function getMonthGrid(value: string): string[] {
  const date = parseDateOnly(value);
  const first = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-01`;
  const start = startOfMondayWeek(first);
  return Array.from({ length: 42 }, (_, index) => addCalendarDays(start, index));
}

/** Desktop Month view reserves a fifth row, then adds a sixth only when the month reaches it. */
export function getMonthDesktopWeekCount(anchor: string): 5 | 6 {
  const month = anchor.slice(0, 7);
  return getMonthGrid(anchor).slice(35).some((date) => date.slice(0, 7) === month) ? 6 : 5;
}

export function getCalendarRange(view: CalendarView, anchor: string): { start: string; end: string } {
  if (view === "month") {
    const dates = getMonthGrid(anchor);
    return { start: dates[0], end: dates[dates.length - 1] };
  }
  if (view === "week") {
    const start = startOfMondayWeek(anchor);
    return { start, end: addCalendarDays(start, 6) };
  }
  return { start: anchor, end: view === "day" ? anchor : addCalendarDays(anchor, 29) };
}

export function itemOccursOn(item: CalendarItem, date: string): boolean {
  return item.startDate <= date && item.endDate >= date;
}

export function calendarItemTimestamp(item: CalendarItem): number {
  if (!item.allDay && "startsAt" in item && item.startsAt) return Date.parse(item.startsAt);
  return parseDateOnly(item.startDate).getTime();
}

function compareCanonical(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function sortCalendarItems(items: CalendarItem[]): CalendarItem[] {
  return [...items].sort((left, right) => {
    const day = compareCanonical(left.startDate, right.startDate);
    if (day !== 0) return day;
    if (left.allDay !== right.allDay) return left.allDay ? -1 : 1;
    const timestamp = calendarItemTimestamp(left) - calendarItemTimestamp(right);
    if (timestamp !== 0) return timestamp;
    const id = compareCanonical(left.id, right.id);
    if (id !== 0) return id;
    const source = compareCanonical(left.source, right.source);
    if (source !== 0) return source;
    return compareCanonical(left.key, right.key);
  });
}

export type CalendarEventRelevance = {
  eventType: CalendarEventType;
  organizerId: string;
  assigneeId: string | null;
  inviteeIds: readonly string[];
  participantIds: readonly string[];
};

/**
 * Canonical business rule behind "Relevant to me" for real Calendar events.
 * Google projection uses this same function regardless of the UI filter state.
 */
export function isCalendarEventRelevantToUser(event: CalendarEventRelevance, userId: string): boolean {
  switch (event.eventType) {
    case "interview":
      return event.assigneeId === userId;
    case "site_visit":
    case "business_trip":
      return event.participantIds.includes(userId);
    case "meeting":
    case "presentation":
    case "general":
    case "internal_review":
      return event.inviteeIds.includes(userId);
    case "work_makeup":
      return event.organizerId === userId;
  }
}

/**
 * Returns whether an item represents a concrete responsibility, participation,
 * or personal calendar state for the user. Audit ownership is deliberately not
 * a fallback: organizer only counts for event types where it is a domain role.
 */
export function isCalendarItemRelevantToUser(item: CalendarItem, userId: string): boolean {
  if (item.source === "calendar_event") {
    return isCalendarEventRelevantToUser({
      eventType: item.eventType,
      organizerId: item.organizer.id,
      assigneeId: item.assigneeId ?? null,
      inviteeIds: item.invitees.map((invitee) => invitee.id),
      participantIds: item.participants.map((participant) => participant.id),
    }, userId);
  }

  switch (item.source) {
    case "project_deadline":
      return item.personIds.includes(userId);
    case "task_deadline":
      return item.task.assigneeId === userId;
    case "work_log_entry":
    case "task_plan_slot":
      return item.userId === userId;
    case "crm_interview":
    case "crm_follow_up":
      return item.responsibleAdminId === userId;
    case "time_off":
    case "time_off_request_admin":
      return item.subjectUserId === userId;
    case "birthday":
    case "team_anniversary":
      return item.member.userId === userId;
    case "salary_payment":
      // Payment reminders are loaded only for administrators, who own the action.
      return true;
    case "studio_day_off":
      // Company-wide days off directly affect every active member's availability.
      return true;
  }

  return false;
}

export function filterCalendarItems(items: CalendarItem[], filters: CalendarFilters, currentUserId: string): CalendarItem[] {
  return sortCalendarItems(items.filter((item) => {
    if (item.source === "calendar_event" && !filters.events) return false;
    if ((item.source === "crm_follow_up" || item.source === "crm_interview") && !filters.events) return false;
    if (item.source === "project_deadline" && !filters.projectDeadlines) return false;
    if (item.source === "task_deadline" && !filters.taskDeadlines) return false;
    if (item.source === "work_log_entry" && !filters.loggedWork) return false;
    if (item.source === "task_plan_slot" && !filters.plannedWork) return false;
    if (item.source === "task_deadline" || item.source === "work_log_entry" || item.source === "task_plan_slot") {
      const own = isCalendarItemRelevantToUser(item, currentUserId);
      if (!(own ? filters.ownTasks : filters.otherTasks)) return false;
    }
    if ((item.source === "time_off" || item.source === "time_off_request_admin") && !filters.timeOff) return false;
    if (item.source === "birthday" && !filters.birthdays) return false;
    if (item.source === "team_anniversary" && !filters.teamAnniversaries) return false;
    if (item.source === "salary_payment" && !filters.salaryPayments) return false;
    if (item.source === "studio_day_off" && !filters.studioDaysOff) return false;
    if (filters.projectId && item.projectId !== filters.projectId) return false;
    if (filters.personId && !item.personIds.includes(filters.personId)) return false;
    if (filters.mine && !isCalendarItemRelevantToUser(item, currentUserId)) return false;
    return true;
  }));
}

export function getDayItems(items: CalendarItem[], date: string): CalendarItem[] {
  return sortCalendarItems(items.filter((item) => itemOccursOn(item, date)));
}

export function getVisibleDayItems(items: CalendarItem[], date: string, limit = 3): { visible: CalendarItem[]; overflow: number } {
  const dayItems = getDayItems(items, date);
  return { visible: dayItems.slice(0, limit), overflow: Math.max(0, dayItems.length - limit) };
}

export type MonthLayoutSegment = {
  itemId: string;
  segmentId: string;
  item: CalendarItem;
  weekIndex: number;
  startColumn: number;
  endColumn: number;
  columnSpan: number;
  lane: number;
  continuesBefore: boolean;
  continuesAfter: boolean;
  showLabel: boolean;
  visibleStartDate: string;
  visibleEndDate: string;
};

/** Returns the compact Month-list projection without mutating the shared item snapshot. */
export function getMonthMobileDayItems(items: CalendarItem[], segments: MonthLayoutSegment[], date: string, limit = 4): { visible: CalendarItem[]; overflow: number } {
  const allDayItemKeys = new Set(segments.map((segment) => segment.itemId));
  const timedItems = getDayItems(items, date).filter((item) => !allDayItemKeys.has(item.key));
  const startingAllDayItems = segments
    .filter((segment) => segment.visibleStartDate === date)
    .map((segment) => segment.item);
  return getVisibleDayItems([...timedItems, ...startingAllDayItems], date, limit);
}

// 72 px/hour leaves a full title line in a 15-minute slot.
export const WEEK_PIXELS_PER_MINUTE = 1.2;
export const MONTH_EVENT_GEOMETRY = {
  cellPaddingBlockStart: 8,
  dateHeaderHeight: 28,
  headerClearance: 8,
  horizontalInset: 8,
  barHeight: 20,
  laneGap: 2,
  textPaddingInline: 8,
  verticalPadding: 0,
  borderInlineStartWidth: 2,
  borderRadius: 6,
} as const;
export const MONTH_LANE_HEIGHT = MONTH_EVENT_GEOMETRY.barHeight;
export const MONTH_LANE_GAP = MONTH_EVENT_GEOMETRY.laneGap;

/** The common vertical origin for every desktop Month item, below the date header. */
export function getMonthItemTop(overlayHeight = 0): number {
  const headerBottom = MONTH_EVENT_GEOMETRY.cellPaddingBlockStart + MONTH_EVENT_GEOMETRY.dateHeaderHeight;
  return headerBottom + MONTH_EVENT_GEOMETRY.headerClearance + (overlayHeight === 0 ? 0 : overlayHeight + MONTH_EVENT_GEOMETRY.laneGap);
}

function getMonthFlowItemOffset(overlayHeight: number): number {
  const headerBottom = MONTH_EVENT_GEOMETRY.cellPaddingBlockStart + MONTH_EVENT_GEOMETRY.dateHeaderHeight;
  return getMonthItemTop(overlayHeight) - headerBottom;
}

export function getMonthItemGeometry({ continuesBefore = false, continuesAfter = false }: Partial<Pick<MonthLayoutSegment, "continuesBefore" | "continuesAfter">> = {}) {
  return {
    leftInset: continuesBefore ? 0 : MONTH_EVENT_GEOMETRY.horizontalInset,
    rightInset: continuesAfter ? 0 : MONTH_EVENT_GEOMETRY.horizontalInset,
    height: MONTH_EVENT_GEOMETRY.barHeight,
    textPaddingInline: MONTH_EVENT_GEOMETRY.textPaddingInline,
    verticalPadding: MONTH_EVENT_GEOMETRY.verticalPadding,
    borderInlineStartWidth: MONTH_EVENT_GEOMETRY.borderInlineStartWidth,
    leftRadius: continuesBefore ? 0 : MONTH_EVENT_GEOMETRY.borderRadius,
    rightRadius: continuesAfter ? 0 : MONTH_EVENT_GEOMETRY.borderRadius,
  };
}

export function getMonthSegmentGeometry(segment: Pick<MonthLayoutSegment, "continuesBefore" | "continuesAfter">) {
  return getMonthItemGeometry(segment);
}

export type MonthLaneLayout = { laneCount: number; overlayHeight: number; itemOffset: number };

export function getMonthLaneLayout(segments: MonthLayoutSegment[], maximumLanes = 3): MonthLaneLayout {
  const laneCount = Math.min(maximumLanes, Math.max(0, ...segments.map((segment) => segment.lane + 1)));
  const overlayHeight = laneCount === 0 ? 0 : laneCount * MONTH_LANE_HEIGHT + (laneCount - 1) * MONTH_LANE_GAP;
  return { laneCount, overlayHeight, itemOffset: getMonthFlowItemOffset(overlayHeight) };
}

export function getMonthDateLaneLayout(segments: MonthLayoutSegment[], date: string, maximumLanes = Number.POSITIVE_INFINITY): MonthLaneLayout {
  const coveringSegments = segments.filter((segment) => segment.visibleStartDate <= date && segment.visibleEndDate >= date);
  const laneCount = Math.min(maximumLanes, Math.max(0, ...coveringSegments.map((segment) => segment.lane + 1)));
  const overlayHeight = laneCount === 0 ? 0 : laneCount * MONTH_LANE_HEIGHT + (laneCount - 1) * MONTH_LANE_GAP;
  return { laneCount, overlayHeight, itemOffset: getMonthFlowItemOffset(overlayHeight) };
}

function isMonthAllDayItem(item: CalendarItem): boolean {
  return item.allDay;
}

/** Splits every all-day item into week-local, deterministic grid segments for Month view. */
export function getMonthLayoutSegments(items: CalendarItem[], dates: string[]): MonthLayoutSegment[] {
  if (dates.length !== 42) throw new Error("Month layout requires exactly 42 dates");
  const visibleStart = dates[0];
  const visibleEnd = dates[dates.length - 1];
  if (!visibleStart || !visibleEnd) return [];

  const segments = items
    .filter(isMonthAllDayItem)
    .filter((item) => item.endDate >= visibleStart && item.startDate <= visibleEnd)
    .flatMap((item) => {
      const clippedStart = item.startDate < visibleStart ? visibleStart : item.startDate;
      const clippedEnd = item.endDate > visibleEnd ? visibleEnd : item.endDate;
      const startIndex = dates.indexOf(clippedStart);
      const endIndex = dates.indexOf(clippedEnd);
      if (startIndex < 0 || endIndex < 0) return [];

      const itemSegments: MonthLayoutSegment[] = [];
      for (let weekIndex = Math.floor(startIndex / 7); weekIndex <= Math.floor(endIndex / 7); weekIndex += 1) {
        const weekStartIndex = weekIndex * 7;
        const segmentStartIndex = Math.max(startIndex, weekStartIndex);
        const segmentEndIndex = Math.min(endIndex, weekStartIndex + 6);
        const segmentStart = dates[segmentStartIndex];
        const segmentEnd = dates[segmentEndIndex];
        if (!segmentStart || !segmentEnd) continue;
        itemSegments.push({
          itemId: item.key,
          segmentId: `${item.key}:${weekIndex}:${segmentStart}:${segmentEnd}`,
          item,
          weekIndex,
          startColumn: segmentStartIndex - weekStartIndex + 1,
          endColumn: segmentEndIndex - weekStartIndex + 1,
          columnSpan: segmentEndIndex - segmentStartIndex + 1,
          lane: 0,
          continuesBefore: item.startDate < segmentStart,
          continuesAfter: item.endDate > segmentEnd,
          showLabel: true,
          visibleStartDate: segmentStart,
          visibleEndDate: segmentEnd,
        });
      }
      return itemSegments;
    });

  const byWeek = new Map<number, MonthLayoutSegment[]>();
  for (const segment of segments) byWeek.set(segment.weekIndex, [...(byWeek.get(segment.weekIndex) ?? []), segment]);

  return [...byWeek.entries()].flatMap(([, weekSegments]) => {
    const laneEnds: number[] = [];
    return [...weekSegments]
      .sort((left, right) => left.visibleStartDate.localeCompare(right.visibleStartDate)
        || right.columnSpan - left.columnSpan
        || left.itemId.localeCompare(right.itemId))
      .map((segment) => {
        const lane = laneEnds.findIndex((endColumn) => endColumn < segment.startColumn);
        const assignedLane = lane === -1 ? laneEnds.length : lane;
        laneEnds[assignedLane] = segment.endColumn;
        return { ...segment, lane: assignedLane };
      });
  });
}

export function getWeekAllDaySegments(items: CalendarItem[], dates: string[]): MonthLayoutSegment[] {
  if (dates.length !== 1 && dates.length !== 7) throw new Error("Timed calendar layout requires one day or one week");
  const visibleStart = dates[0];
  const visibleEnd = dates[dates.length - 1];
  if (!visibleStart || !visibleEnd) return [];

  const segments = items.filter((item) => item.allDay && item.endDate >= visibleStart && item.startDate <= visibleEnd).map((item) => {
    const visibleStartDate = item.startDate < visibleStart ? visibleStart : item.startDate;
    const visibleEndDate = item.endDate > visibleEnd ? visibleEnd : item.endDate;
    const startColumn = dates.indexOf(visibleStartDate) + 1;
    const endColumn = dates.indexOf(visibleEndDate) + 1;
    return {
      itemId: item.key, segmentId: `${item.key}:week:${visibleStartDate}:${visibleEndDate}`, item, weekIndex: 0,
      startColumn, endColumn, columnSpan: endColumn - startColumn + 1, lane: 0,
      continuesBefore: item.startDate < visibleStartDate, continuesAfter: item.endDate > visibleEndDate,
      showLabel: true, visibleStartDate, visibleEndDate,
    };
  });

  const laneEnds: number[] = [];
  return segments.sort((left, right) => left.visibleStartDate.localeCompare(right.visibleStartDate)
    || right.columnSpan - left.columnSpan || left.itemId.localeCompare(right.itemId)).map((segment) => {
    const lane = laneEnds.findIndex((endColumn) => endColumn < segment.startColumn);
    const assignedLane = lane === -1 ? laneEnds.length : lane;
    laneEnds[assignedLane] = segment.endColumn;
    return { ...segment, lane: assignedLane };
  });
}

type ZonedDateTime = { date: string; minute: number };

function getZonedDateTime(value: string | Date, timeZone: string): ZonedDateTime {
  const parts = zonedParts(value instanceof Date ? value : new Date(value), timeZone);
  return { date: `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`, minute: parts.hour * 60 + parts.minute };
}

type TimedWeekItem = Extract<CalendarItem, { source: "calendar_event" | "crm_follow_up" | "crm_interview" | "time_off" | "time_off_request_admin" | "work_log_entry" | "task_plan_slot" }>;

export type TimedWeekSegment = { itemId: string; segmentId: string; item: TimedWeekItem; date: string; startMinute: number; endMinute: number };
export type TimedWeekLayoutSegment = TimedWeekSegment & { column: number; columnCount: number };

export function normalizeCalendarTime(value: string | null): string | null {
  if (value === null) return null;
  const match = /^(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(value);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour <= 23 && minute <= 59 ? `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}` : null;
}

export function getTimeOffTemporalSemantics(input: { allDay: boolean; startTime: string | null; endTime: string | null }) {
  if (input.allDay) return { allDay: true, startTime: null, endTime: null };
  return { allDay: false, startTime: normalizeCalendarTime(input.startTime), endTime: normalizeCalendarTime(input.endTime) };
}

function timeToMinute(value: string): number | null {
  const normalized = normalizeCalendarTime(value);
  if (!normalized) return null;
  const [hour, minute] = normalized.split(":").map(Number);
  return hour * 60 + minute;
}

function getTimedWeekItemRange(item: CalendarItem, timeZone: string): { item: TimedWeekItem; start: ZonedDateTime; end: ZonedDateTime } | null {
  if (!item.allDay && "startsAt" in item && item.startsAt && item.endsAt) {
    return { item, start: getZonedDateTime(item.startsAt, timeZone), end: getZonedDateTime(item.endsAt, timeZone) };
  }
  if ((item.source !== "time_off" && item.source !== "time_off_request_admin") || item.allDay || !item.startTime || !item.endTime) return null;
  const startMinute = timeToMinute(item.startTime);
  const endMinute = timeToMinute(item.endTime);
  if (startMinute === null || endMinute === null || item.startDate !== item.endDate || endMinute <= startMinute) return null;
  return { item, start: { date: item.startDate, minute: startMinute }, end: { date: item.endDate, minute: endMinute } };
}

export function getTimedWeekSegments(items: CalendarItem[], dates: string[], timeZone = APPLICATION_TIME_ZONE): TimedWeekSegment[] {
  const visibleDates = new Set(dates);
  return items.flatMap((item) => {
    const range = getTimedWeekItemRange(item, timeZone);
    if (!range) return [];
    const { item: timedItem, start, end } = range;
    // CRM stores only a start instant; give its marker minimum visual space without inventing a duration.
    if (timedItem.source === "crm_interview") end.minute = Math.min(start.minute + 1, 24 * 60);
    const lastDate = end.minute === 0 ? addCalendarDays(end.date, -1) : end.date;
    const result: TimedWeekSegment[] = [];
    for (let date = start.date; date <= lastDate; date = addCalendarDays(date, 1)) {
      if (!visibleDates.has(date)) continue;
      const startMinute = date === start.date ? start.minute : 0;
      const endMinute = date === end.date ? end.minute : 24 * 60;
      if (endMinute > startMinute) result.push({ itemId: timedItem.key, segmentId: `${timedItem.key}:timed:${date}`, item: timedItem, date, startMinute, endMinute });
    }
    return result;
  });
}

export function getTimedWeekLayout<Segment extends Pick<TimedWeekSegment, "itemId" | "segmentId" | "date" | "startMinute" | "endMinute">>(
  segments: Segment[], preferences?: { columns: ReadonlyMap<string, number>; activeItemId?: string },
): (Segment & { column: number; columnCount: number })[] {
  const byDate = new Map<string, Segment[]>();
  for (const segment of segments) byDate.set(segment.date, [...(byDate.get(segment.date) ?? []), segment]);
  return [...byDate.values()].flatMap((daySegments) => {
    const ordered = [...daySegments].sort((left, right) => left.startMinute - right.startMinute || (right.endMinute - right.startMinute) - (left.endMinute - left.startMinute) || left.itemId.localeCompare(right.itemId));
    const clusters: Segment[][] = [];
    let cluster: Segment[] = [];
    let clusterEnd = -1;
    for (const segment of ordered) {
      if (cluster.length && segment.startMinute >= clusterEnd) { clusters.push(cluster); cluster = []; clusterEnd = -1; }
      cluster.push(segment); clusterEnd = Math.max(clusterEnd, segment.endMinute);
    }
    if (cluster.length) clusters.push(cluster);
    return clusters.flatMap((group) => {
      const laneEnds: number[] = [];
      const assigned = group.map((segment) => {
        const column = laneEnds.findIndex((endMinute) => endMinute <= segment.startMinute);
        const assignedColumn = column === -1 ? laneEnds.length : column;
        laneEnds[assignedColumn] = segment.endMinute;
        return { segment, column: assignedColumn };
      });
      // Permute whole lanes, so preserving a visual column cannot introduce overlaps or extra lanes.
      const columns = new Map<number, number>();
      const used = new Set<number>();
      const ranks = Array.from({ length: laneEnds.length }, () => Number.POSITIVE_INFINITY);
      if (preferences) {
        const active = assigned.find(({ segment }) => segment.itemId === preferences.activeItemId);
        if (active) {
          const preferred = preferences.columns.get(active.segment.segmentId);
          if (preferred !== undefined && preferred >= 0) {
            const target = Math.min(preferred, laneEnds.length - 1);
            columns.set(active.column, target);
            used.add(target);
          }
        }
        for (const { segment, column } of assigned) {
          const preferred = preferences.columns.get(segment.segmentId);
          if (preferred !== undefined) ranks[column] = Math.min(ranks[column], preferred);
        }
      }
      // Insert the active lane without reversing the neighbors' existing left-to-right order.
      const laneOrder = Array.from({ length: laneEnds.length }, (_, column) => column).sort((left, right) => ranks[left] - ranks[right] || left - right);
      for (const column of laneOrder) {
        if (columns.has(column)) continue;
        let target = 0;
        while (used.has(target)) target++;
        columns.set(column, target);
        used.add(target);
      }
      return assigned.map(({ segment, column }) => ({ ...segment, column: columns.get(column) ?? column, columnCount: laneEnds.length }));
    });
  });
}

export function getTimedEventHeight(startMinute: number, endMinute: number, pixelsPerMinute = WEEK_PIXELS_PER_MINUTE): number {
  return Math.max(0, (endMinute - startMinute) * pixelsPerMinute);
}

export function getInitialWeekScrollTop(dates: string[], now: Date, timeZone = APPLICATION_TIME_ZONE): number {
  const current = getCurrentWeekTimePosition(dates, now, timeZone);
  return Math.max(0, current ? current.minute - 90 : 8 * 60) * WEEK_PIXELS_PER_MINUTE;
}

export function getCurrentWeekTimePosition(dates: string[], now: Date, timeZone = APPLICATION_TIME_ZONE): { dayIndex: number; minute: number } | null {
  const current = getZonedDateTime(now, timeZone);
  const dayIndex = dates.indexOf(current.date);
  return dayIndex === -1 ? null : { dayIndex, minute: current.minute };
}

export function mergeCalendarItem(items: CalendarItem[], updated: CalendarItem): CalendarItem[] {
  const map = new Map(items.map((item) => [item.key, item]));
  if (updated.source === "calendar_event" && updated.recruitingCycleId) map.delete(`crm_interview:${updated.recruitingCycleId}`);
  map.set(updated.key, updated);
  return sortCalendarItems([...map.values()]);
}

export function removeCalendarItem(items: CalendarItem[], key: string): CalendarItem[] {
  return items.filter((item) => item.key !== key);
}

/** Adopt a refresh, retaining only mutations completed after that refresh began. */
export function reconcileCalendarItems(incoming: CalendarItem[], refreshBase: CalendarItem[], current: CalendarItem[]): CalendarItem[] {
  const baseByKey = new Map(refreshBase.map((item) => [item.key, item]));
  const currentByKey = new Map(current.map((item) => [item.key, item]));
  const result = new Map(incoming.map((item) => [item.key, item]));
  for (const item of refreshBase) if (!currentByKey.has(item.key)) result.delete(item.key);
  for (const item of current) if (baseByKey.get(item.key) !== item) result.set(item.key, item);
  return deduplicateCalendarItems([...result.values()]);
}

export function deduplicateCalendarItems(items: CalendarItem[]): CalendarItem[] {
  const uniqueItems = new Map<string, CalendarItem>();
  for (const item of items) {
    const identity = item.source === "time_off" || item.source === "time_off_request_admin"
      ? `time_off:${item.id}`
      : item.key;
    const existing = uniqueItems.get(identity);
    if (!existing || (existing.source === "time_off" && item.source === "time_off_request_admin")) {
      uniqueItems.set(identity, item);
    }
  }
  return sortCalendarItems([...uniqueItems.values()]);
}

export function isValidEventRange(startsAt: string, endsAt: string): boolean {
  return Number.isFinite(Date.parse(startsAt)) && Number.isFinite(Date.parse(endsAt)) && Date.parse(endsAt) > Date.parse(startsAt);
}

export function isValidTimeOffRange(input: { startDate: string; endDate: string; allDay: boolean; startTime?: string | null; endTime?: string | null }): boolean {
  if (!DATE_ONLY.test(input.startDate) || !DATE_ONLY.test(input.endDate) || input.endDate < input.startDate) return false;
  if (input.allDay) return !input.startTime && !input.endTime;
  if (input.startDate !== input.endDate || !input.startTime || !input.endTime) return false;
  return input.endTime > input.startTime;
}

export function canTransitionTimeOff(status: TimeOffStatus, next: TimeOffStatus, role: "admin" | "employee"): boolean {
  if (role === "employee") return status === "pending" && next === "cancelled";
  return (status === "pending" && ["approved", "rejected", "cancelled"].includes(next))
    || ((status === "approved" || status === "rejected") && next === "cancelled");
}

export function isCoworkerRequestVisible(status: TimeOffStatus): boolean {
  return status === "approved";
}

export type CalendarTimeOffTitleLabels = {
  outOfOffice: string;
  pendingRequest: string;
  rejectedRequest: string;
  unknownEmployee: string;
};

export function getCalendarItemDisplayTitle(item: CalendarItem, labels: CalendarTimeOffTitleLabels): string {
  if (item.source !== "time_off" && item.source !== "time_off_request_admin") return item.title;
  const subjectName = item.subjectName || labels.unknownEmployee;
  const statusLabel = item.source === "time_off" || item.status === "approved"
    ? labels.outOfOffice
    : item.status === "pending" ? labels.pendingRequest : labels.rejectedRequest;
  return `${subjectName}: ${statusLabel}`;
}

export function canAttendCalendarEvent(input: { eventStudioId: string; personStudioId: string; projectId: string | null; eventType: CalendarEventType; personProjectIds: string[] }): boolean {
  if (input.eventStudioId !== input.personStudioId) return false;
  if (input.projectId === null || input.eventType === "meeting" || input.eventType === "presentation" || input.eventType === "interview") return true;
  return input.personProjectIds.includes(input.projectId);
}

export function normalizeCoworkerTimeOff(input: { id: string; userId: string; employeeName: string; startDate: string; endDate: string; startTime: string | null; endTime: string | null; allDay: boolean; status: TimeOffStatus }): Extract<CalendarItem, { source: "time_off" }> | null {
  if (!isCoworkerRequestVisible(input.status)) return null;
  const subjectName = input.employeeName;
  const temporal = getTimeOffTemporalSemantics(input);
  return { source: "time_off", key: `time_off:${input.id}`, id: input.id, title: subjectName, startDate: input.startDate, endDate: input.endDate, allDay: temporal.allDay, projectId: null, personIds: [input.userId], subjectUserId: input.userId, subjectName, startTime: temporal.startTime, endTime: temporal.endTime };
}

export function normalizePrivateTimeOff(input: { id: string; userId: string; employeeName: string; requestType: TimeOffRequestType; status: TimeOffStatus; startDate: string; endDate: string; startTime: string | null; endTime: string | null; allDay: boolean; privateNote: string | null; reviewNote: string | null; reviewedBy: string | null; reviewedAt: string | null; currentUserId: string }): Extract<CalendarItem, { source: "time_off_request_admin" }> | null {
  if (input.status === "cancelled" || input.status === "rejected") return null;
  const subjectName = input.employeeName;
  const temporal = getTimeOffTemporalSemantics(input);
  return { source: "time_off_request_admin", key: `time_off_request_admin:${input.id}`, id: input.id, title: subjectName, startDate: input.startDate, endDate: input.endDate, allDay: temporal.allDay, projectId: null, personIds: [input.userId], subjectUserId: input.userId, subjectName, requestType: input.requestType, status: input.status, startTime: temporal.startTime, endTime: temporal.endTime, privateNote: input.privateNote, reviewNote: input.reviewNote, reviewedBy: input.reviewedBy, reviewedAt: input.reviewedAt, isOwn: input.userId === input.currentUserId };
}
