import { expect, it } from "vitest";
import { buildWorkLogDraft, clearWorkLogDraft, readLastWorkLogDraftDate, readWorkLogDraft, restoreWorkLogDraft, writeWorkLogDraft } from "./work-log-draft";
import { dailyWorkLogSchema } from "./work-log";

const task = "00000000-0000-4000-8000-000000000001";
const round = "00000000-0000-4000-8000-000000000002";
const interval = { startsAt: "2026-12-02T11:00:00.000Z", endsAt: "2026-12-02T12:00:00.000Z" };
const lunch = { startsAt: "2026-12-02T10:00:00.000Z", endsAt: "2026-12-02T10:30:00.000Z" };
const day = dailyWorkLogSchema.parse({
  date: "2026-12-02", draftScope: "studio:reviewer", timerSnapshot: { [round]: 20 },
  submittedAt: null, calendar: { minutes: 0, categories: [] },
  rows: [{ activity_kind: "review", task_id: task, review_round_id: round, minutes: 20, title: "Review",
    projectId: null, stage: null, stageName: null, projectName: null, roundNumber: 1 }],
});

function browserStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    key: index => [...values.keys()][index] ?? null,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: key => { values.delete(key); },
  };
}

it("restores a saved browser draft by account and date while merging later review timer minutes", () => {
  const storage = browserStorage();
  const draft = buildWorkLogDraft(day, [{ ...day.rows[0], minutes: 60, time_blocks: [interval] }], [lunch]);
  if (!draft) throw new Error("Expected changed intervals");
  const legacyDraft = { ...draft, view: "list" };
  const raw = writeWorkLogDraft(storage, day.draftScope, day.date, legacyDraft);
  const stored = readWorkLogDraft(storage, day.draftScope, day.date);
  if (!stored) throw new Error("Expected an interval draft");
  expect(readWorkLogDraft(storage, "another-studio:reviewer", day.date)).toBeNull();
  expect(readWorkLogDraft(storage, "studio:another-member", day.date)).toBeNull();
  expect(readWorkLogDraft(storage, day.draftScope, "2026-12-01")).toBeNull();
  expect(readLastWorkLogDraftDate(storage, day.draftScope)).toBe(day.date);

  const fresh = { ...day, rows: [{ ...day.rows[0], minutes: 25 }], timerSnapshot: { [round]: 25 } };
  expect(restoreWorkLogDraft(fresh, stored.draft)).toEqual({
    rows: [{ ...fresh.rows[0], minutes: 65, time_blocks: [interval] }], lunchBreaks: [lunch],
  });
  clearWorkLogDraft(storage, day.draftScope, day.date, raw);
  expect(readWorkLogDraft(storage, day.draftScope, day.date)).toBeNull();
  expect(readLastWorkLogDraftDate(storage, day.draftScope)).toBeNull();
});

it("keeps only later timer minutes when a draft removes a timed review", () => {
  const baseline = { ...day, rows: [{ ...day.rows[0], minutes: 60, time_blocks: [interval] }] };
  const draft = buildWorkLogDraft(baseline, [], []);
  if (!draft) throw new Error("Expected removal draft");
  const fresh = { ...baseline, timerSnapshot: { [round]: 24 }, rows: [{ ...baseline.rows[0], minutes: 64 }] };
  expect(restoreWorkLogDraft(fresh, draft).rows).toEqual([{ ...fresh.rows[0], minutes: 4, time_blocks: [] }]);
  expect(buildWorkLogDraft(baseline, baseline.rows, [])).toBeNull();
});
