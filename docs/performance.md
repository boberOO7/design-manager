# StudioFlow performance checks

Run `pnpm perf:check` from this checkout with local Supabase running at the current migration and Playwright Chromium installed. Leave port 3100 free and avoid concurrent builds, fixture tests or other benchmarks. The existing Playwright config obtains local credentials, builds Next in production mode, starts it on loopback and stops it after the run. The build needs enough RAM for TypeScript and access to the configured Next fonts.

The benchmark always owns its build and server. Unset `PLAYWRIGHT_BASE_URL`, `PLAYWRIGHT_WEB_SERVER_COMMAND`, `STUDIOFLOW_AI_TEST_DB_CONTAINER`, `SUPABASE_WORKDIR` and `DOCKER_CONTEXT`. It requires the local Docker socket, this checkout’s Supabase containers, API port 54321 and DB port 54322. The server receives the local URL and credentials at build and runtime. This isolates the app and database targets. The build may still download fonts.

Use a dedicated local stack. Teardown removes the randomly created studio and dependent records in one SQL transaction, then attempts removal of both created Auth accounts. Forced process termination or an unavailable service can leave fixture data. Never clean up by name or email prefix.

Use the same hardware, Chromium, Node, database migration and background workload on both sides of an application comparison. Record any intentional schema differences. Measure cold server starts separately from this warm server test.

## What the gate checks

[Playwright scenario](../tests/e2e/performance.spec.ts) uses a temporary admin and real authentication, 60 projects, 150 assigned tasks, 170 completed review intervals and 2,040 member rows. It verifies visible rows, a working search, both Finance panels, the unchanged Finance fingerprint, the caller and the complete timer response. Fixture teardown runs in `finally`. The scenario uses seven fresh browser contexts per viewport and the same server. Desktop uses 1440×1000. Mobile uses Chromium touch emulation at 390×844 with no CPU or network throttling. Service workers are blocked. The authenticated preview remains account-gated.

- Dashboard timing starts at document navigation and ends at the first visible hydrated workload. The warm sample reopens the document in the same context after navigating away. The authentication helper's first landing is excluded.
- Projects → Statistics → Projects uses actual links. Each duration starts at the click and ends at the first observed visible frame with the list or credits panel ready. Opening the mobile drawer is outside the measured click. The request budget counts Next router prefetch headers throughout this journey. It excludes deliberate API calls.
- Direct document samples use the visible Statistics credits, first inbox row, Calendar month grid, and the later of the two ready Finance sections. Search ends when the matching row is visible and no other inbox rows remain. JS is the sum of completed script resource transfers observed at Dashboard readiness. Long-task excess above 50 ms is diagnostic.
- The timer API measures 28 serial authenticated GETs through JSON decoding. Each read may synchronize a timer. Keep every measurement local.

The command prints individual samples under `PERFORMANCE` and attaches the JSON to the test. It exits nonzero on failed assertions or budget overruns. The limits in the spec are local regression alarms calibrated on 2026-12-14. Use the median for browser scenarios. Only the API has a p95 gate. A small browser sample cannot establish a tail percentile.

| Scenario | Median ceiling | Other limit |
| --- | ---: | ---: |
| Dashboard fresh / warm | 550 / 350 ms | 600,000 JS transfer bytes at fresh readiness |
| Each module click including the return | 500 ms | Journey prefetch count ≤ 8 desktop, ≤ 4 mobile |
| Statistics / Tasks / Calendar documents | 250 / 300 / 350 ms | |
| Inbox search / Finance both panels | 60 / 700 ms | |
| Timer API | 70 ms | p95 ≤ 100 ms |

The budgets allow headroom over measured medians, including a second, slower cluster near 400 ms on route changes. Request counts catch speculative traffic even on fast networks. On failure, check the failed samples, data assertions, server logs and resource pressure. Confirm noisy timings on an idle machine against the last passing revision. Preserve the existing limits until a representative new baseline and the reason for the change are recorded.

### Calibration evidence

The three optimized runs used one admin, a warm server and seven contexts per viewport. Direct Statistics medians were 171–173 ms, timer medians 44–47 ms and timer p95 values 53–62 ms. The timer p95 is the second slowest of 28 serial calls. The 250 ms Statistics and 70 ms timer median limits would have flagged the original 265 ms and 79 ms. Most other latency limits also pass the original build. They catch large regressions, without establishing a production SLO. The fixture has no concurrent users or scheduled dependency chain.

Median prefetch counts fell from 47 to 2 on desktop and 42 to 0 on mobile. For each context, summing the three click durations before taking the median gives 1,112 → 798 / 799 / 612 ms on desktop and 862 → 881 / 872 / 866 ms on mobile. This excludes drawer time and pauses. Projects already disabled prefetch. Statistics also changed its data loading. The experiment cannot isolate a latency effect of prefetch alone.

A separate Node undici observer counted response headers from the local Supabase API during one full run per build. Path totals were 4,175 → 2,579 across both viewports, including background reads, speculative traffic and API calls. Auth user and studio membership reads accounted for 1,349 of the 1,596 fewer responses. This observer excludes direct browser traffic, fixture SQL and internal SQL statements. The standard gate measures prefetch counts independently.

## Production baseline before release

On 2026-12-14 from 02:20 to 16:40 UTC, Vercel production deployment `dpl_2je64EMzjg4Y3b17c9Au3hGXao8k` ran SHA `9a928a5fc2e14b4854825914e20b3ad1ad638092` in `dub1`. The audit recorded 9,385 function invocations. Timings below are function durations in ms. Page traffic includes RSC and potential speculative reads.

| Segment | Calls | p50 | p95 |
| --- | ---: | ---: | ---: |
| Hot functions | 9,267 | 197 | 968 |
| Cold functions | 90 | 873 | 2,574 |
| Hot GET /api/review-timers | 3,924 | 420 | 973 |
| /dashboard | 208 | 105 | 2,171 |
| /projects | 15 | 264 | — |
| /projects/[projectId] | 1,429 | 85 | 710 |
| /my-tasks | 218 | 77 | 1,849 |
| /statistics | 172 | 92 | 519 |

Supabase’s separate 24-hour window ending around 16:44 UTC contained 5,114 timer session reads (origin p50/p95 155/398 ms), 5,080 timer syncs (24/88 ms) and 134 schedule refreshes (102/535 ms). PostgreSQL logged one 40P01 involving two refreshes in the day. These observations have no deployment tag or shared request trace. The cause of intermittent user-visible stalls remains open.

## Focused checks

- For Statistics source demand, run `pnpm exec vitest run src/data/queries/statistics.test.ts -t 'defers unused|streams production|shared all-history|fails closed'`.
- For timer access and schedule behavior, run `pnpm exec supabase test db supabase/tests/review_timer_visibility.test.sql supabase/tests/template_workday_schedule.test.sql --local`.
- For browser history isolation, run `pnpm exec playwright test tests/e2e/projects-navigation-cache.spec.ts -g 'default history reuse|cold Projects intent'` with the same local server rules.

After an authorized release, compare observed traffic on the exact deployment ID with a comparable prior window. Split hot and cold functions, GET and POST, real navigations and speculative requests where observable. Compare timer GET count, duration and CPU, Supabase origin timings, schedule lock errors and Finance section timings. Do not use historical cumulative SQL totals as a deployment-specific comparison.
