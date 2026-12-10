# Finance

Finance is a separate, studio-scoped management/cash-planning domain. Access
is administrator-only. Project lifecycle, CRM budgets, equipment/service costs,
Calendar salary reminders, and Leaderboard bonuses do not create Finance data.
`/finance` owns the management Overview; `/finance/accounts` owns setup/accounts; `/finance/movements` owns actual cash and recorded
balances; `/finance/expected` owns expectations and matching; `/finance/categories`
owns classification; `/finance/schedules` owns compensation and recurring rules;
`/finance/planning` owns cash budgets, rolling forecasts and saved scenarios;
`/finance/reports` owns economic Management P&L and project profitability. The
operational routes remain in primary Finance navigation; Accounts and Categories
remain deep-linkable configuration routes available through the Finance manage menu.
All inherit the same administrator-only layout and messages.
Project details adds an administrator-only `view=finance` tab with Payments,
Expenses and Result workspaces (`financeTab`); legacy `stream` links remain valid.
Income streams are a selector inside Payments. Contractual payments are grouped
by `finance_project_orders`, with one order-management flow for price, schedule,
proposal revisions and commercial confirmation.

## Project commercial orders

- `finance_order_work_directions` associates orders with one or several same-project
  directions; a direction can have several orders. Composite tenant/project FKs,
  finance-admin RLS and guarded RPCs protect links. Default/legacy orders link to
  the default direction; `create_finance_direction_order` creates the selected
  association atomically and preserves existing request idempotency.
- Associations provide scope, never amounts: totals still aggregate canonical
  orders once. Commercial area/pricing snapshots, cash and production area ×
  coefficient remain separate. A sole linked direction may seed a new pricing
  form with its primary and additional components, each calculated at Finance's
  four-decimal area precision, without changing existing contractual snapshots. Shared-order
  profitability stays project/order-level; no automatic allocation is invented.
- Direction Finance uses the same terms/payment workspace as Project Finance.
  Its summary includes only exclusively linked confirmed orders; linked shared
  orders retain full, explicitly non-allocated schedules below it. Query scoping
  happens before pagination. Direction tabs retain context; expenses and result
  link to project-level reporting without inventing direction cost/profit shares.
- The UI calls orders agreements. New terms open the price/schedule builder before
  persisting an order. `create_finance_direction_order` accepts a complete plan and
  optional `confirm: true`, atomically composing existing order creation and
  confirmation with unchanged request idempotency. Drafts/proposals stay available.
  Project Finance retains unique-order totals, a direction/shared-agreement overview,
  all income streams, related bank receipts, explicit project cash attribution,
  expenses and result reporting. Full related receipts are listed without treating
  them as attributed project totals; explicit attribution remains a separate measure.
  Area pricing defaults and mismatch actions use a sole linked direction's
  equivalent area; a multi-direction agreement requires its own commercial area.
- Earning milestone stages must belong to linked directions. Link edits cannot
  orphan active milestones. Completion of production tasks never creates cash or
  client acceptance. Stage tombstones retain financial history labels.
- Orders are stable studio/Project identities; design terms remain immutable,
  order-scoped revisions. Supervision, other income, expenses, trips, labor and
  profitability remain Project-level. Existing agreement history belongs to the
  default order; omitted order IDs in legacy commercial calls resolve only there.
- Drafts store a validated, versioned plan payload with stable draft row keys.
  They create no terms, expected items, forecast income or recognition sources.
  Explicit confirmation materializes canonical terms/payments atomically using
  the existing pricing/VAT/discount engine. Proposal generation is not acceptance.
  Discarded drafts retain their proposal/history records; confirmed orders cannot
  be deleted or returned to draft.
- Terms, payment links and proposals carry immutable order ownership. Guarded
  RPCs, composite tenant/Project references and admin RLS enforce that scope.
  Existing schedule/currency/history locks apply within each order.
- Project contractual totals sum confirmed orders within native-currency buckets.
  The compact summary displays gross value, matched settlements, remaining value
  after settlements and non-cash closures, and the next expected payment. It does
  not count project cash attribution or recognized revenue as paid. All converted
  summary measures use one dated display-FX basis; unavailable rates fall back to
  native subtotals. Stored settlement/reporting FX is never restated.
- Recording from a payment automatically allocates forward only inside its order.
  The project Payments workspace can apply existing receipts to active payments
  across orders and independent income streams. Its preview uses native balances
  and receipt-date FX, reusing the recorded NBU snapshot for the same receipt and
  currency pair when present. Manual settlement rates are supported.
  The default schedule also surfaces independent other-income payments under
  Additional payments, retaining their original stream for edits and cancellation.
- Recognition sources and caps resolve ownership from terms/payment IDs, including
  historical reversals. Project profitability aggregates native remaining revenue
  per order while retaining historical recognized FX and incomplete-data signals.
- Proposal revisions are order-scoped. Version 2 snapshots identify the order and
  source revision; version 1 snapshots and their stored PDF bytes remain readable
  unchanged. Draft proposals use draft rows; confirmation creates fresh expected
  item IDs without rewriting saved proposal snapshots.

Result defaults to the available lifetime recognition history and identifies
missing historical coverage separately from incomplete costs. Studio-wide receipt
candidates appear only in explicitly opened matching/attribution flows.

## Foundation and balance cutover

- One `finance_settings` row defines the studio's reporting currency and cutover
  date. The cutover is a balance boundary, independent of historical reporting.
  Setup openings represent cash at the **beginning** of that
  date; they are neither revenue nor expense and are not transaction records.
- Setup starts as a draft. Administrators can correct settings and account
  currencies/openings until explicitly finalizing setup. Finalization records
  the actor/date and requires an active account. Admins can reopen while no
  posted cash movement or realized trip expense exists. Draft cutover dates may
  be in the future, but finalization requires cutover on
  or before today's `Europe/Kyiv` business date. A database trigger also protects
  direct finalized inserts/updates; the requested date is never silently changed.
  Legacy future-finalized setups can use the balance-start flow to confirm a
  current/past boundary without resetting finalized state or changing history.
- After finalization, reporting and account currencies stay locked. Balance start
  remains editable through `change_finance_cutover`: administrators must confirm
  openings for **every** account, including archived accounts, with new dated FX
  valuations for nonzero foreign openings. The RPC checks setup/account context,
  serializes under the Finance settings lock, and saves the date/openings atomically.
  It uses the existing account opening stock and immutable planning-request audit
  for retries; it never rewrites or deletes movements. Only its private transaction
  context unlocks opening guards; caller-controlled session settings cannot do so.
  Ordinary settings edits with existing accounts cannot move cutover without this flow.
  Setup reopening remains limited to studios without posted movements or realized
  trip expenses; unpaid expectations and payroll do not block it. Later accounts
  start with zero setup stock and may record a dated account-opening ledger event.
  Renaming, archiving and restoring remain available; archival never removes cash.
- An account represents one independent cash pool/currency pocket. Its
  `account_type` (`bank`, `cash`, `payment_service`, `other`) is UI metadata only;
  existing accounts default to `other`. A card using
  an existing balance does not create another pool. Archived accounts and their
  openings remain historical data; archival never removes balances.
- Accounts have a `(studio_id, id)` unique key for future tenant-safe references.
  There is no client delete path; foreign keys restrict destructive parent deletion.
- Account creation requires a request UUID, retained for the create form's lifetime
  and renewed for each new Add account flow. Draft account creation uses
  `save_finance_account`; finalized creation with a dated opening uses
  `create_finance_account_with_opening`. Both use the studio lock and immutable
  `finance_planning_requests` audit. Identical retries,
  including concurrent or lost-response retries, return the original account ID;
  changed payloads conflict. Recovery still works after finalization, valuation,
  rename or archival and never resets those fields. Separate request IDs allow
  legitimately identical accounts. Existing-account edits retain their usual guards.
- `finance_currencies` is an ISO 4217 reference snapshot with monetary minor units,
  extended through migrations. It includes currencies beyond CRM's four choices.
  Opening amounts use exact PostgreSQL numeric, reject excess currency precision
  instead of rounding, and support negative/zero balances. The current input range
  is ten integer digits and up to four fractional digits. Monetary arithmetic and
  reporting-valuation rounding happen in PostgreSQL, never in the client.

## Historical opening valuation

- Nonzero foreign openings carry a reporting amount, FX rate/source/effective date,
  and valuation actor/time on `finance_accounts`. The reporting currency and
  financial date are the studio's cutover context. Rates follow Phase 2: reporting
  units per one account-currency unit, dated NBU for UAH or explicit manual input,
  with exact numeric rounding once to reporting-currency precision.
- Accounts provides an explicit valuation action using the same historical FX
  resolver as movements. NBU requests use the cutover date, never today. Missing
  rates save nothing and require retry or an explicit manual fallback. Same-currency
  openings use their original amount; zero foreign openings require no assumed rate.
- Draft valuations may be corrected. Changing the opening amount or account currency clears stale draft
  valuations. Permitted reporting-currency changes also clear them; atomic cutover
  changes replace them with newly confirmed valuations. Finalization requires
  all nonzero foreign openings to be valued, including archived accounts. Context
  checks under the Finance parent lock reject stale submissions.
- Older finalized setups retain missing valuations until an admin explicitly
  completes them. This exception only fills absent valuation fields; it never
  unlocks amounts, currencies or cutover. Outside an atomic balance-start change,
  completed finalized opening valuation
  and provenance are immutable, including against direct privileged edits.
- Valuation creates no ledger entries, cash activity or expected items. Native
  account balances use confirmed opening amounts. Consolidated cash history from
  balance start
  sums its opening valuations and on/after-cutover movements’ stored reporting values;
  cash before that boundary is unknown rather than inferred from later opening stock.
  Current balances and rolling Forecast still use report-date FX independently.

## Actual cash and historical valuation

- `finance_movements` is the immutable event header; `finance_movement_entries`
  holds its signed account effects. A single guarded RPC creates the whole event.
  Ordinary incoming/outgoing movements and owner distributions have one primary
  entry. Transfers have source and destination entries and an optional fee entry.
- Recorded balance is opening stock at the current cutover plus signed entries
  with `financial_date >= cutover_date`, including dated openings, adjustments,
  reversals and archived-account history. Lifetime entry count still guards late
  openings; pre-cutover entries remain immutable historical records.
  `finance_account_balances` derives it; there is no
  mutable balance cache. `account_opening` and `balance_adjustment` movements
  have `balance` nature, a financial date, immutable signed entries, and no
  operating category or expected-payment availability. `finance_cash_effects`
  retains them for dated cash-balance history; `finance_planning_actuals`
  excludes them from Cash Flow, P&L, budgets, payroll and forecast actuals.
  Both balance and cash-effect views use `security_invoker=true` and preserve RLS.
- Actual movements require finalized setup and a date from 1900 through today in
  `Europe/Kyiv`; income/expense reporting, project attribution and category actuals
  follow that date even before cutover. Accounts, forecast cash and balance-derived
  Overview/Dashboard values all use `finance_account_balances`. Overview operating cash result/flows
  use the selected reporting period without clipping it to cutover, including in
  display-currency conversion. For cash planning, unpaid receivables/payables remain expectations
  regardless of originating date; economic recognition is confirmed separately. Dated stock openings/reconciliations still require
  a date on/after cutover. New postings reject archived accounts.
  The `(studio_id, account_id, currency)` and studio/reporting-currency references
  also prevent foreign-account links or mismatched snapshot currencies.
- New ordinary movements select a studio category; its direction/nature determine
  operating, financing/non-operating or owner-distribution semantics. Posted
  category names and nature are snapshots. Phase 2 free-text history is retained
  without rewriting old rows. Transfers retain their separate semantics. Owner
  distributions remain outside operating expenses and future P&L expenses.
- Transfer principal is never income/expense. Same-currency principal amounts
  must match. Cross-currency transfers preserve both actual amounts; their ratio
  records the realized conversion facts independently of reporting FX. A fee is
  additional to principal, charged to the source account in its currency, and
  classified separately as operating. A fee charged elsewhere is a separate
  outgoing movement. Reporting differences between transfer legs stay transfers;
  no operating exchange gain/loss is manufactured.
- Each entry stores its account currency, reporting currency, exact rate,
  rounded reporting amount, source and effective date. Rates are reporting units
  per **one** account-currency unit, with up to ten decimal places. Matching
  currencies use explicit identity valuation. Manual cash entry and correction
  attempt the default reporting provider (currently NBU); source adapters share a
  dated units-per-one contract. Cross rates are derived through UAH when needed.
  NBU's range response checks `rate_per_unit`, currency and `exchangedate` exactly.
  Reporting shares validated public UAH quotes for past effective dates through
  the Next Data Cache by currency, year and Kyiv refresh day. The provider
  still handles current and future reporting dates and all NBU write quotes
  through request-local reads. Missing historical dates use the exact provider
  lookup and failed bucket reads expire from pending work.
  A missing quote leaves the reporting amount/rate/source/date all NULL while
  native cash remains valid. Affected historical/category totals and P&L are
  unresolved, including display-currency conversions, rather than partial totals.
  Details expose a small manual fallback through `value_finance_movement`.
  Completion fills only missing valuation metadata, mirrors technical reversals,
  and cannot alter cash or replace a resolved valuation. Same-date unresolved
  cancellation pairs have no reporting effect and remain recoverable in history.
  NBU snapshots are fetched by the app; direct authorized RPC input remains
  administrator-supplied valuation data, not a bank-certified rate.
- Movement updates/deletes and entry cash/identity changes are blocked by grants
  and history triggers; entry reporting metadata permits only the guarded
  completion described above. `correct_finance_movement` atomically reverses the current
  record on its original date and posts its replacement on the corrected date,
  preserving historical reporting and balance-cutover semantics. Append-only
  `finance_movement_corrections` links original, reversal and replacement; repeated
  corrections form a chain. Existing reversal guards and settlement releases apply;
  ordinary replacement payments must be matched again. Linked trip cash appends a
  replacement trip entry through the existing trip posting/reconciliation rules;
  incompatible changes roll back and require the trip editor (including per-diem
  amount/currency changes). A reversal copies and negates every original entry,
  including fees and reporting valuations, and can refer to archived accounts.
  Only one reversal per original is allowed; reversals cannot be reversed.
- Cash Movement normally pages `finance_current_movements`, excluding technical
  reversals and reversed originals. Details expose correction chains through
  `get_finance_movement_history_ids`; the History view also recovers standalone
  storno records. The UI's “Сторнувати” cancels a mistake on its original date.
  Real refunds remain separate visible movements on their actual dates.
- An actual refund is different from correcting a recording mistake. It links to
  an incoming/outgoing original, uses the same account, carries the opposite cash
  direction, and uses the refund date's valuation. Partial refunds are allowed;
  their unreversed total cannot exceed original principal. Refund entries must be
  reversed before reversing their original. Dates cannot precede the original.
  The refund link remains necessary for future contra-revenue/expense reporting.
- Studio/request UUID uniqueness and the Phase 1 parent-row lock serialize
  retries, refunds, reversals and archival. Identical retries return the event ID;
  changed payloads conflict. The form retains its request ID across errors. The
  action checks a previously stored submission before another FX lookup, so a lost
  response can be retried during an outage without creating another movement.

## Categories, expectations and settlement

- `finance_categories` is a flat studio catalog seeded when settings are created,
  and backfilled for existing setups. Defaults cover project/supervision/contractor
  income, staff costs, ordinary expenses, financing and owner distributions. Default
  labels are localized; administrator names are stored as entered. Names can change;
  direction/nature cannot. Unused custom categories may be deleted; referenced custom
  categories and all system/default categories archive instead. Archive/restore
  preserves references and posted snapshots.
  UI labels use the stable `default_key` only while a category retains its system
  name. Renamed/custom categories display exactly as stored. Structured movement
  history localizes that system identity; legacy rows with no `category_id` display
  their original free-text snapshot unchanged.
  Case/space-insensitive uniqueness prevents duplicate names within a direction/nature.
  A posting trigger requires an active category for new ordinary movements; refunds
  and reversals inherit the original snapshot, including legacy/archived categories.
- Categories required by active or future schedule terms cannot be archived,
  including payroll's implicit employer-cost/remittance category and terms beyond
  the forecast horizon. Unknown payroll costs retain that dependency. New payroll
  terms reject an archived required cost category with a restoration instruction;
  restoring a legacy archived dependency allows occurrence maintenance to recover.
- `finance_expected_items` holds incoming/outgoing amounts and currencies without
  creating account effects. Commitment (tentative/agreed/cancelled), certainty
  (fixed/estimated), contractual due date and expected payment date are independent.
  Explicit `is_established` means the studio is entitled to collect or obliged to pay;
  it requires agreed, fixed value. Agreed future contract value alone is not receivable.
  Cancellation clears established status but retains existing settlement history.
- `finance_expected_balances` derives settled/remaining, unpaid/partial/settled,
  due timing, and established outstanding amounts. Only positive outstanding
  incoming/outgoing balances enter receivable/obligation filters. An unpaid or partial
  item can also be overdue. Moving forecast timing never changes contractual due dates.
  Edits use optimistic versions; submitted revisions remain in the immutable planning
  request audit. Amount cannot fall below effective settlement. After allocation history
  exists, currency/direction/reporting nature are locked; descriptive/category edits
  within the same nature remain possible, including unchanged archived categories.
- Manual expected-payment creation defaults to agreed/fixed and exposes one expected
  cash date; it does not establish a receivable/payable or contractual deadline.
  Existing records retain their dates, status, description and established value
  on edit. Replanning the expected date never moves the contractual overdue boundary.
- `finance_allocations` is immutable signed matching history referencing original
  incoming/outgoing movement IDs and expected-item IDs through same-studio keys.
  Positive allocations support many-to-many and partial matching; negative releases
  reference a specific earlier allocation. No match or release creates money.
  Allocation amount is in obligation currency; payment amount is in account
  currency. Contextual payment recording supports cross-currency settlement with
  a frozen dated rate, while matching an existing movement still requires the same
  currency. Direction and nature must match. Owner withdrawals are allocatable
  as outgoing owner distributions; they cannot settle operating expenses. Transfers,
  fees and refunds are not independently allocatable payments.
- `finance_payment_availability` derives original principal less unreversed refunds
  (or zero after original reversal), less effective allocations. It stays broad so
  any compatible historical incoming/outgoing movement can be matched, including an
  ordinary standalone transaction. `finance_actionable_unapplied` is the narrower
  attention surface: it contains positive availability explicitly posted as an
  advance/prepayment or with allocation history. Contextual overpayments and released
  matches therefore remain visible, while ordinary unallocated rent, utilities or
  standalone income do not imply unfinished work. Archived-account history remains
  matchable. Cancellation prevents new allocations.
- All matching writes take the same studio-settings lock as ledger posting. They
  validate both item remaining value and payment availability within that transaction.
  Request UUID/payload auditing makes retries idempotent and conflicting reuse fail.
  `record_finance_expected_payment` composes the existing cash RPC with allocation in
  one transaction; a failed match rolls back the cash posting too.
- Project recording uses `record_finance_project_payment` for one real movement and
  an editable, selected-forward allocation batch. It checks the full compatible
  schedule snapshot under the studio lock and conserves native principal with
  cumulative currency rounding. `finance_project_payment_context` retains validated
  project context through correction chains; it does not attribute reporting cash.
- `finance_project_receipt_balances` counts each current receipt once per project.
  An explicit cash split provides that project's received amount. Without a
  split, exclusive project context can carry the receipt's native principal;
  ambiguous shared receipts contribute only their applied parts. Project-funded
  allocation is limited by both the project's available share and global
  unapplied cash. Reporting attribution remains a separate ledger.
- `allocate_finance_project_receipts` rechecks the confirmed preview under the
  studio Finance lock and commits the whole batch of existing-cash allocations
  with one request ID. A replay returns the recorded result. No cash movement
  is posted. Retaining a cross-currency settlement on cancellation preserves
  the original FX and applied native amounts.
- `finance_settlement_adjustments` is immutable non-cash remainder closure history.
  Guarded closure requires an incoming project payment with effective cash
  settlement and an explicit reason; reversal appends its correction. Remaining balances subtract active closures;
  `settled_amount`, collected cash/VAT and recognition exclude them. Refunds release
  cash allocations only; fixed closures remain until explicitly reversed. Agreement
  details disclose `closed_amount`; cancelling a closed item requires reversal first.
- A cash-entry trigger reconciles settlement when a refund or original reversal posts.
  Refunds consume unapplied availability first, then release the newest allocations
  until matching fits the remaining money. Releases link to the causing cash event.
  Reversing a refund restores **unapplied** availability; it does not resurrect old
  matches that may have been replaced. Administrators explicitly rematch that money.
  Manual unmatching also appends a reasoned release without altering the payment.

## Access and mutation boundary

`getActiveStudioAdmin()` resolves the verified actor through the canonical
membership resolver. `private.is_finance_admin()` also requires an active profile,
active admin membership, and exactly one active studio membership. It does not
consult the profile role mirror. This is intentionally stronger than the legacy
membership-only `private.is_studio_admin()` predicate.

All Finance tables have RLS and authenticated SELECT only. Guarded RPCs own
setup saves/finalization, accounts, categories, expected items, matching and cash corrections. They derive audit actors
from `auth.uid()` and verify the supplied studio. Private helpers have restricted
execution and empty search paths. Account mutations lock the setup row before
writing, serializing them with settings changes/finalization; triggers enforce
identity and historical invariants. Finance emits no ordinary project activity
or notifications containing private data.

## Project agreements, income, and expenses

- CRM Lead proposals reuse the same proposal editor, designs and PDF renderer.
  Their explicit quote terms (manual number, fixed/area price, discount, VAT and
  payment shares) use the shared Finance arithmetic but create no Project,
  Finance order, agreement or expected payments. V3 snapshots have `projectId:
  null` and `leadId`; V1/V2 project snapshots remain supported unchanged.
  `crm_lead_proposals` retains immutable snapshots/PDF bytes and revision history
  on the Lead, including after conversion. The first manually entered number
  stays fixed across revisions. Tenant-admin SELECT RLS and a renderer-only save
  RPC enforce ownership, verified actor, idempotency and source/revision freshness.
  Lead deletion is restricted while it owns proposal history.
- Commercial proposals on Project Finance use the saved design agreement’s Gross
  client total and the same active payment rows, names, percentages and compact
  client notes. Project/site address is carried from CRM Lead through project
  create/edit; linked Lead company/email/phone remain the contact source.
  The leading number in the project name becomes the proposal number; revisions
  retain the first generated number. Presentation fields may change for a proposal,
  while prices and schedule remain Finance-owned. `finance_project_proposals`
  stores an immutable client-only JSON snapshot and the generated PDF bytes.
  `designVariant` is presentation-only (`classic`, `measured-space`,
  `quiet-monument`, `folded-plane`). Missing legacy fields and first drafts use
  the original `classic` layout. New revisions inherit the latest saved variant;
  saved revisions reopen their stored design and PDF bytes without regeneration.
  Presentation-only `showPercentages` controls the payment schedule's share column
  across layouts and continuation pages. Missing values keep shares visible;
  new proposal revisions inherit the latest saved choice without changing amounts.
  Optional `finance_project_plan_revisions.area_calculation` (and draft-plan
  `areaCalculation`) freezes actual area/coefficient for the commercial calculation.
  Proposals explain non-unit coefficients from that snapshot only; legacy/fixed
  pricing stays compact, with no backfill from current direction values.
  Optional `area_components` / draft `areaComponents` stores named actual-area ×
  coefficient inputs inside that revision; `rate_per_m2` remains shared. Each
  calculated area rounds to Finance's four-decimal precision, then their sum
  enters the unchanged area × rate, discount, VAT and schedule engine. Displayed
  position amounts use cumulative rounding to close to the agreement list value.
  Commercial component edits never update direction/productivity m². Production
  components belong to the direction and only seed fresh commercial terms;
  later direction edits do not rewrite financial revision snapshots. Proposals
  freeze the components and their original shared tariff in the client snapshot.
  Reusable business contacts live on `studios` (website, email, phone, business
  address); guarded admin saves supply new drafts, and each proposal snapshots
  the actual contact values used.
  Guarded creation checks current source data under Finance/project locks, supports
  request retries, and applies Finance-admin RLS. Only the trusted server renderer
  may persist PDF bytes; its verified actor is rechecked in SQL; saved downloads never regenerate
  from live data. React PDF creates A4 documents with embedded Ukrainian fonts;
  PDF.js previews those same bytes. Internal revenue-tax/P&L estimates are excluded.


- Project Finance presents project value, collected, outstanding receivables and
  future planned payments separately. Unscheduled contract value is an actionable
  exception, not dated forecast cash. The next project payment uses expected date
  before due date and is selected independently of list pagination and filters.
  The Payments selector keeps order payments separate from supervision, contractor
  bonuses and other income; compact rows disclose settlement actions and history.

- `finance_project_terms` retains immutable, numbered design/supervision revisions
  with the actor and a required agreement/amendment note. Current terms are the
  latest revision per design order (or Project-level supervision), not a copied CRM budget. Saves use the existing studio lock,
  request audit/idempotency, and optimistic revision checks.
- Project terms also snapshot optional VAT rate and net/gross input basis. Their
  stored net, VAT and gross amounts use the agreement currency's minor units;
  existing revisions remain VAT-not-applicable with unchanged amounts. A schedule
  inherits its applicable revision, without a per-payment VAT override.
- Project Expected items store gross receivables plus their own net/VAT snapshot;
  existing items retain their exact gross values and zero VAT. Later agreement
  revisions never revalue existing items or allocations. The builder allocates
  rounded VAT cents across agreement-basis installments so a full schedule
  closes to the agreement gross amount; metadata edits retain each installment's
  allocated split, while manual amount edits enter gross. Allocation rows snapshot signed net/VAT in obligation currency,
  including partial refund releases. Reversing a refund restores that VAT only
  while the cash remains unapplied; a later match uses the new obligation
  snapshot. Cross-currency cash and settlement FX stay in their existing
  currencies and rates.
- The value/payment builder supports fixed pricing or area × rate. Immutable
  `finance_project_plan_revisions` records the area/rate used and reviewed item
  order alongside the canonical terms revision; legacy revisions remain fixed
  values. Later project-area edits only show a mismatch. Recalculation requires
  a new reasoned revision. Native agreement currency stays authoritative; current
  NBU/UAH references are read-only context and never enter contract or ledger values.
- Percentage templates distribute the editable contractual value after subtracting
  the **full** scheduled value of every active item with any allocation history,
  including released/refunded matches. Protected rows are not written by the builder.
  Percentage previews use integer minor units, floor intermediate payments and put
  the remainder in the final payment. Area pricing rounds once to currency precision.
  Keep-existing and manual amount modes still require explicit reconciliation;
  an intentional unscheduled remainder has no manufactured date.
- `save_finance_project_plan` composes the canonical terms, item and cancellation
  RPCs under the same studio lock. It checks revision and complete active-item
  versions/history, rejects over-allocation, applies decreases before increases,
  and records one idempotent request. Removed unpaid items are reasonedly cancelled,
  never deleted. Existing expected IDs survive edits, protected history is retained,
  and the operation creates no cash. Pricing snapshots use admin-only RLS and
  immutable history; `finance_project_plan_items` reads in caller context.
- `finance_project_items` adds permanent project/source context to Phase 3 expected
  items. It contains no separate payment or settlement state. Design, supervision,
  contractor bonus, and other income use incoming Finance expectations. Project
  payment recording composes the existing ledger/allocation RPC and returns to
  the originating project; global matching sees the same expected and movement IDs.
  `record_finance_project_income` creates a bonus/other expectation and records its
  same-currency receipt/allocation in one transaction. The parent planning request
  owns retries; failures roll back all child writes. Supervision retains its own
  terms, visit and month-generation workflows.
  The separate project-expense stream uses the same project link with outgoing
  operating expectations. Payment or matching creates a ledger allocation, not a
  second expense; paid amounts and cross-currency settlement/cash snapshots remain
  immutable. `finance_categories.project_expense_enabled` limits the project selector
  to outgoing operating categories while keeping the global category identity.
- Design schedules have arbitrary names/counts, independent due/expected dates,
  and the agreement currency. Active scheduled amounts cannot exceed the current
  contract. A shortfall stays **unscheduled**, with no invented forecast date.
  Currency is fixed after any schedule history. Value-only amendments leave the
  schedule unchanged; the value/payment builder explicitly saves a reviewed unpaid
  schedule with its value revision in one transaction. Submitted revisions remain
  in the planning audit. After any allocation history, project-item amount,
  currency, category, due date and certainty are locked even through the global RPC.
  Expected timing, description and established status remain editable.
- Project expectation cancellation uses `cancel_finance_project_expectation`, with
  a required reason, item version and effective-settlement check under the studio
  lock. Refunds alone never cancel an expectation. With no retained settlement,
  cancellation preserves the original amount, terms, payment and allocation history.
  With retained settlement, explicit confirmation atomically releases its matches,
  cancels the original and re-matches that exact amount to a fully paid replacement
  in the same Project/order/stream/currency. Releases and the original-to-replacement audit
  are append-only; neither path changes cash. Cancelled items cannot be reopened.
  The original permanently retains visit/month billing identity. Closed unpaid value
  leaves receivables and timed forecasts; the commercial agreement total stays intact
  and its unscheduled remainder still requires a separate explicit agreement amendment.
- Design terms version a project-level `none` / `percentage` / `fixed` discount.
  `amount` remains the list price in the entered Net/Gross basis; `discount_amount`
  is rounded in contract currency before calculating canonical discounted Net/VAT/Gross.
  Existing revisions default to no discount with unchanged money. Revenue-tax estimates
  use discounted Net; schedules, receivables and cash use discounted Gross. Discount
  creates no expense or movement. The builder redistributes editable payments while
  retaining protected payment and settlement snapshots. New proposal snapshots include
  list price, discount inputs/amount, agreed basis amount and final Net/VAT/Gross; old
  proposal snapshots and PDF bytes stay immutable.
- `finance_project_totals` uses exact database numeric, grouped by stream/currency.
  Design contract totals expose net revenue, VAT, and gross client amount;
  collected net/VAT comes from allocation snapshots while collected, outstanding,
  planned and unscheduled cash values remain gross. Cash Flow, balances and
  forecasts stay gross. `finance_project_vat_actuals` is a separate caller-context
  VAT adjustment for the dashboard operating cash result, so project VAT is excluded from revenue and
  never inserted as an expense or tax payable.
  Collected is effective allocated money (net of releases), not all cash on a
  receipt that happens to partly settle the project. Excess remains a global
  actionable credit. Planned is active remaining value not established as receivable; the
  contract's unscheduled remainder is shown separately. Opening balances never enter
  these totals. Future project due dates do not infer established entitlement in
  the form; existing stored entitlement is preserved when editing.
- Monthly supervision is a full-calendar-month rate with an effective start and
  optional inclusive end, not a finite lifetime contract. An explicit admin action
  generates at most 12 months per batch, with month-end due/expected dates and
  established status false. Stable project/month uniqueness skips already generated
  months across retries and revisions, including cancelled occurrences. No background
  billing or catch-up job runs. New supervision revisions start after generated
  months; existing expected items are never rewritten or automatically cancelled.
- Per-visit charges require selection of an existing, non-cancelled same-project
  Calendar site visit and an explicit save. Calendar already requires site visits
  to be concrete, non-recurring events. Applicable terms are selected for the
  visit's Kyiv date, including historical revisions. The form defaults amount and
  currency to that revision and identifies manual pricing through an explicit override
  control. An override survives visit selection changes. Contract-default submissions
  verify the applicable revision and price again at save; manual prices retain their
  applicable agreement link and request audit. Monthly-retainer visits still need
  explicit extra-charge confirmation and deliberately entered amount and currency;
  unrelated current per-visit terms never seed a historical retainer extra. Explicit
  manual prices survive visit selection changes.
  One permanent charge identity per visit prevents duplicate billing. Custom/manual
  supervision expectations remain available. Changing or stopping supervision is
  an explicit effective-dated revision, independent of project status.
- Contractor bonuses are income to the studio. New entries default to agreed/fixed;
  existing entries retain their stored commitment/certainty on edit. Bonuses can
  reference an existing contractor; studio ownership is verified through its category.
  Contractor names and visit titles/dates are snapshotted in private Finance context.
  Foreign keys restrict deletion of referenced projects, contractors and visits;
  billed visits cannot change studio, project or event type. Operational rename,
  rescheduling, cancellation, completion, pause and archive never rewrite Finance.
- All project Finance tables and caller-context views use the existing strict
  Finance admin boundary. Employees get no tab/data and direct `view=finance` is
  denied. Private terms and amendments do not enter project activity/notifications.

## Employee compensation and recurring studio obligations

- Payroll terms choose `fixed` or `per_m2`. Piecework terms store a separate
  four-decimal rate and no fixed monthly amount. Rates apply by service month;
  forward piecework amendments preserve earlier unconfirmed terms as well as
  consumed history. Active productivity attributions and project inclusion flags
  provide the same personally credited m² as productivity, grouped in Kyiv time.
- `finance_payroll_earning_revisions` stores immutable monthly confirmations and
  corrections: source m²/rate snapshots, calculated pay, manual difference, final
  net/gross compensation and employee payout. Admin-only preview/confirmation
  RPCs use source digests, optimistic revisions and existing request idempotency.
  The latest confirmation supplies both the expected payout and `finance_labor_source`;
  legacy fixed salaries retain their existing source until explicitly corrected.
- Unconfirmed piecework uses estimated payments for completed output only. Future
  amounts remain undetermined and produce forecast coverage diagnostics. Deferred
  attribution/project-inclusion triggers refresh draft payments after work changes;
  the existing maintenance worker also reconciles them. Reads never write.
  `record_finance_payroll_payment` accepts an optional reviewed `earningDigest`:
  it validates the pre-payment quote, confirms the unchanged calculated piecework
  amount, and settles cash/advances in one transaction. Financial preview changes
  or payment errors roll back confirmation too; retries reuse the original payment
  request. Standalone confirmation remains available for explicit corrections.
  Later source changes stay visible but
  do not alter confirmed pay without an explicit correction.
- Monthly corrections can reduce pay below existing settlements, including to
  zero, through the payroll RPC only. Cash and allocation history stay intact;
  expected balances expose overpayment separately from nonnegative amounts still
  payable. There is no automatic carry-forward. Existing refund, movement
  correction and economic-recognition adjustment workflows remain authoritative.
  Piecework reporting does not prorate already earned output by elapsed workdays;
  existing Worklog rules still determine project attribution.
- `finance_payroll_cash` owns salary payments and explicit advances by employee.
  Actual cash uses the selected bank/cash account currency; salary credit and
  remaining obligations retain the salary currency (UAH or USD). Same-currency
  payouts use identity FX; cross-currency payouts freeze account units per one
  salary unit separately from optional reporting valuation.
  Advances freeze their salary-currency credit at identity or the actual
  advance-date NBU/manual rate;
  subsequent salary payments deduct that credit before converting the unpaid
  balance to the selected account currency at their own payment-date rate.
  `finance_payroll_credit_availability`
  derives remaining credit from existing cash, refunds and signed allocations.
  An advance is valid with zero production and carries unused credit forward.
  Ordinary salary cash stays tied to its obligation: corrections preserve that
  link, and accrued overpayment never becomes another month's advance implicitly.
  Guarded preview/payment RPCs check the salary/credit digest under the existing
  studio lock and preserve original dated allocation FX. Applying credit alone
  records allocations without inventing a cash movement or requiring current FX,
  including partial advance application. The generic movement
  correction flow also preserves employee ownership and resolves a changed-date
  or changed-currency advance rate explicitly. Advances do not create a second
  labor expense.
- The configuration page stacks full-width compensation and recurring sections.
  Compact salary rows show employee, amount/basis, payout timing and actionable
  attention; only exceptional periods are exposed. Detailed costs and immutable
  history sit behind disclosure. New agreements default employer cost to explicit
  zero; admins can choose unknown. Forecast groups missing payroll costs by
  employee and component.
- Forms use month-level effective periods, with remittances/employer costs exposed
  for gross pay or on request. Bonus notes and initial recurring-agreement notes
  are optional, with localized defaults; recurring revisions still require a reason.
  Recurring next-payment links use maintained, unsettled expected items and their
  expected-date override, excluding cancelled and past items; no cadence is
  recalculated in the browser.
- Optional team setup lists active employees without an unstopped payroll agreement.
  Shared currency, basis and payout defaults allow per-person overrides; initial
  months use employment start, bounded by any previous permanent stop. Each selected
  row uses the existing guarded save with its own stable request ID. Successful rows
  stay saved and locked while failed rows can be corrected and retried; existing
  agreements and revisions are never updated by this workflow.
- Recurring groups are studio-owned, one-level organizational metadata persisted in
  `finance_recurring_groups`; nullable `finance_schedules.group_id` means Ungrouped
  for existing rules. Groups can mix financial categories and currencies. Creation,
  rename, ordering and assignment use admin-guarded RPCs and tenant-scoped RLS;
  direct writes remain denied. Group moves update no terms, expected items,
  obligations, ledger entries or reporting classification. The recurring-save
  wrapper atomically assigns a group while delegating all financial validation to
  the existing schedule RPC; replay cannot undo a later organizational move.
  Checkboxes and Ctrl/Cmd-click select recurring rules across groups. Bulk moves
  call the same guarded assignment per rule: completed moves are retained, failures
  remain selected for retry, and assigning the same destination again is safe.
  No financial fields are accepted by the bulk organization action.
- `/finance/schedules` is admin-only. `finance_schedules` identifies either an
  employee's monthly payroll or a recurring studio obligation;
  `finance_schedule_terms` holds numbered, effective-dated revisions. Terms use
  service-month starts and optional inclusive month ends internally; payroll forms
  select and display the effective payout occurrence, derived from the configured
  payout day and month offset. A payroll term stays editable until a payout is
  established/allocated or a payroll cost completion is recorded. Saving collapses
  the unused revision suffix and refreshes unpaid expectations, including overdue
  and manually generated periods. Paid or finalized terms stay immutable, and
  later changes create new revisions. A newer unused revision can be deleted
  to restore the preceding agreement for unpaid payouts. An entirely unused payroll configuration
  can be removed; its audit record remains while projections are cancelled.
  Recurring revisions cannot split an existing multi-month service period.
  The first payroll form suggests the employee's Team start payout month when
  available; later Team edits do not change the saved term. History lists only
  finalized payroll terms and derives valid-through from the next revision,
  submitted end and permanent stop boundary.
- Payroll keeps agreed compensation (net/gross), employee payout, optional
  employee deductions/remittances and additional employer cost separate. Admins
  supply amounts; PostgreSQL validates exact currency precision and agreement
  arithmetic. Net equals payout, with remittances additional; gross equals payout
  plus explicit deductions. Unknown costs remain null, confirmed zero is explicit,
  and estimated employer cost remains estimated. New or edited payroll terms default
  omitted deductions and employer contributions to known zero; deliberate unknown
  period facts remain separate from term defaults.
  There is no statutory tax engine.
- Net-pay forms accept additional remittances: blanks mean zero on save, and an
  explicit secondary choice retains unknown amounts. Gross requires known
  deductions to derive payout. Existing estimated employer costs stay estimated
  until explicitly confirmed or cleared to zero on save.
- A one-time migration converts existing blank optional payroll components to
  known zero, including previously explicit unknowns. Unused active terms are
  normalized in place; consumed terms receive a forward revision after protected
  periods. Existing occurrences receive append-only zero component completions,
  preserving prior terms, cost revisions, recognition snapshots and cash. Nonzero
  amounts and estimates remain unchanged. Future deliberate unknowns stay supported.
  The follow-up `20261006205034` corrects remaining blank optional components in
  existing terms in place without creating forward amendments. It preserves salary
  amounts, payout dates, revision numbers, period cost facts, recognition snapshots
  and cash; recurring terms are excluded. An unresolved explicit unknown period
  fact blocks this correction until resolved through the existing completion RPC.
- Expected payroll items expose completion of originally unknown remittances and
  employer costs for past service months or earned/allocated payouts. The guarded
  `complete_finance_payroll_cost` RPC appends reasoned, versioned facts to
  `finance_payroll_cost_revisions`; retries use the existing planning request audit.
  Positive amounts create/revise the separate expected component, while explicit
  zero or unknown cancels an unsettled component without inventing a zero payment.
  Established components and any allocation history prohibit further completion
  edits. The global editor cannot bypass these audited amount/state corrections.
  Salary terms, payouts and cash remain unchanged; automatic maintenance preserves
  completed occurrences. Compensation amendments preserve each settled period,
  including any released allocation; other unpaid periods can adopt the new terms.
  Forecast diagnostics read the latest explicit
  completion state, and estimated expectations retain existing forecast semantics.
- Recurring studio terms select any outgoing category, monthly/quarterly/yearly
  cadence, fixed/estimated value and tentative/agreed commitment. The category's
  immutable nature keeps owner distributions non-operating. Each interval starts
  from the revision's effective month. Paydays clamp to month-end; a payment may
  fall in the period's start month or the next month.
- Saving a rule maintains expected occurrences from the current planning boundary
  through the twelve-month horizon. The existing automatic-expense worker extends
  that coverage for every finalized studio, including those without recognition
  enabled. Planning, Forecast, schedule and administrator Calendar reads never
  reconcile or create occurrences.
  `finance_obligations` is permanent employee/service-period/source context, and
  `finance_obligation_items` links its components to ordinary expected items.
  Schedule/month and employee/payroll-month uniqueness prevent duplicates across
  retries, revisions and cancellations. No new cash or settlement store exists.
  Each component supports the existing partial allocation, correction and reversal
  flow. Expected items initially have `is_established=false`; admins explicitly
  confirm earned obligations. Maintenance does not mean earning or payment. The
  guarded generation RPC remains available for exceptional historical backfill,
  but is not exposed in the normal schedule workflow.
- Payroll payout, remittance and bonus amounts and contractual dates are protected
  even through the global editor. Expected timing, description, cancellation and
  earned status remain editable. Studio and employer-cost estimates can be
  explicitly reconciled through the existing audited expected-item editor.
  Generated components show their employee and service period in Expected items.
- Team removal and profile deactivation permanently stop the old payroll schedule
  from the next service month, atomically with deactivation. Past ungenerated
  months can still be backfilled; created obligations and settlement history survive.
  Untouched future projections are cancelled from the stop boundary.
  Restoration never restarts pay; a new schedule must begin after the prior stop
  and can reuse system-cancelled employee/month identities. Membership-first locks
  coordinate payroll generation with Team removal, followed by the existing Finance lock.
- Cancellation requires schedule ownership. A replacement may adopt an unprotected,
  system-cancelled occurrence only with valid replacement terms and a stopped prior
  owner. The same obligation and component IDs acquire explicit replacement ownership;
  predecessor maintenance cannot cancel them, regardless of processing order.
- Rates apply to whole months, with no automatic proration for joining/leaving or
  partial recurring intervals. Admins must explicitly reconcile partial-period
  obligations before marking them earned. A one-off employee bonus is a separate
  admin-authored payout and service period, including for a former member; it never
  changes base salary or reads Leaderboard awards.
- Calendar reads `finance_payroll_calendar`, an amount-free, caller-context view
  of created payout/bonus expected dates (falling back to contractual dates).
  Only admins query it; underlying strict Finance RLS also denies employee reads.
  Membership dates produce birthdays/anniversaries only. An admin's own configured
  pay is included. These are reminders, not paid events or stored Calendar events;
  no financial amounts reach ordinary notifications, activity or Google projection.

## Cash Budget and rolling Forecast

`/finance/planning` is the admin-only operational planning view. It is separate
from the Finance Overview. Cash budgets retain their cash basis; the separate
recognition book below supplies Management P&L. No sales-pipeline inference,
recurrence generation job or tax engine is implied.

- Local Forecast, Budget and Forecast history modes share this route; Forecast is
  the default. Horizon/scenario changes apply immediately and retain manual rates.
  Planning uses the shared `getFinanceOverview` loader, whose canonical forecast supplies
  both summaries/chart and monthly detail under one calculation and FX scope.
  Historical flow bars cover the last three calendar months through today; category
  comparison covers the forecast horizon. They retain separate date labels.
  Attention, monthly detail and assumptions are disclosures. Budget's annual
  category matrix opens the existing immutable revision editor; it creates no cash.
  History compares a selected snapshot with subsequent recorded cash.

- `finance_budget_revisions` stores twelve monthly amounts per studio, year and
  existing category. Amounts are explicitly approved in the studio reporting
  currency, with currency precision enforced in PostgreSQL. Any conversion used
  while preparing a budget belongs in its required approval/revision note, not
  in ledger FX or forecast assumptions. Saving appends an immutable revision;
  optimistic revision checks and request IDs protect concurrent edits/retries.
  `finance_current_budget` selects the latest category/year revision. Zero is an
  explicit amount; an absent budget is not zero. Budget writes never create
  expectations, allocations or ledger entries. The editor supports filling all
  twelve months, followed by individual adjustments, and shows revision history.
- `calculate_finance_forecast` calculates in one database statement with exact
  numeric arithmetic. The default horizon is the current calendar month plus
  five following months; alternatives are three months, through December, and
  twelve months. Actual = historical recorded cash in the selected months through
  today (Europe/Kyiv). Remaining = unsettled expected cash still due to occur.
  Full-period Forecast = Actual + Remaining; budget is only a comparison baseline.
  No budget envelope contributes cash and no recurrence rule contributes money.
- Existing `finance_expected_balances.remaining_amount` is the only expectation
  amount. Project design/supervision/contractor bonuses, payroll components,
  recurring obligations and owner distributions all enter via their stable
  expected-item identities. Gross salary is never added alongside payout and
  remittances. Cancelled and fully settled items contribute no remaining cash.
  Confirmed includes `agreed`, including estimated amounts; Including planned
  adds `tentative`. Certainty, commitment and earned/established status remain
  independent. Owner distributions remain non-operating.
- Forecast data loading first asks the guarded schedule reconciler to cover the
  selected 3/6/year-end/12-month horizon. It creates or updates stable expected
  occurrences, then `calculate_finance_forecast` reads those items only. Rule rows
  remain diagnostics and never contribute a second amount. Repeated reconciliation
  is duplicate-safe; payroll revisions update eligible unpaid current and future
  projections, preserving earned status. Past, allocated and manually cancelled
  items remain intact.
- Expected payment date takes priority over contractual due date; due date is
  the fallback only when expected timing is absent. Past outgoing dates roll
  forward to today as immediate exposure, including overdue obligations without
  revised timing. A future revised expected date takes priority even if overdue.
  Incoming items with no date or stale past timing stay outside dated totals,
  retain their amount, and require attention. Truly undated outgoings also stay
  undated. Per-item dates and contractual dates survive monthly aggregation.
- `finance_planning_actuals` projects the existing cash effects with historical
  valuations. Refunds/reversals are signed contra-values in the original category
  direction. Transfer principal is excluded; fees are operating expenses.
  Uncategorized legacy cash and transfer fees are shown explicitly. Opening
  balances are never category actuals. Pre-cutover periods are marked unavailable.
- Future FX is an explicit flat-rate assumption: for UAH reporting the server
  requests today's effective NBU rate using the existing dated resolver. The
  same rate is held across the horizon; it is not a prediction. Admins may supply
  manual overrides, required for other reporting currencies or unsupported NBU
  rates. Each rate retains currency, source and effective date. Missing rates
  never become identity or zero and mark known totals incomplete. Actual ledger
  FX is never changed. Refreshing a live forecast may change assumptions;
  snapshots preserve them. Authorized RPC rates remain admin-supplied data.
- Cash projection starts with recorded account balances (including archived
  accounts) revalued at forecast rates, then adds only remaining net cash.
  Recorded actuals are already in that opening point and are not added again.
  This cash valuation is distinct from historical category actuals and introduces
  no manufactured operating exchange gains/losses.
- Unknown employer costs/remittances remain null and produce attention items,
  even if the known payout was settled. Payroll diagnostics are grouped by
  employee and missing component. Missing schedule periods are coverage
  diagnostics only, starting one service month before the current month to catch
  next-month payroll. Missing supervision months and unscheduled contract value
  are also flagged. Schedule coverage is normally repaired before calculation;
  any remaining diagnostic signals an exceptional recovery case. Supervision remains
  explicitly generated in Project Finance. Totals with unresolved issues
  are labelled known subtotals, not complete forecasts. No future sales are invented.
- `finance_forecast_snapshots` saves immutable versioned expectations, original
  dates/classification/source IDs, remaining category/month totals, FX assumptions,
  budget revision references/values, coverage issues and the valued cash baseline.
  Actual ledger rows and actual category totals are not copied. Saving recalculates
  server-side under the Finance lock, with idempotent requests. Snapshot comparison
  uses `finance_movements.posting_order > snapshot.capture_order`, allocated by a
  private monotonic sequence under that same studio lock. Transaction-start
  timestamps remain unchanged and do not decide inclusion; retries retain the
  original capture. Snapshot lists use capture order, then legacy timestamps.
  Pre-migration movements have order zero. Older snapshots keep their original
  assumptions but have no reconstructible ordering boundary: saved expectations
  remain visible, and comparison explicitly requires a new capture.
  Comparison reads live historical actuals posted after capture, with financial dates from
  the capture day through the horizon. Thus later same-day payments are included;
  current-month comparison is partial. Historical backdated corrections can change
  observed actuals, but never the saved expectation. The UI lists the latest 50
  snapshots and 100 yearly budget revisions; older records remain stored.
- Tables have the existing strict Finance-admin RLS and SELECT-only grants;
  immutable triggers and guarded RPCs own writes. Caller-context report functions
  also check active-admin identity explicitly. Reporting scans are database-side,
  so the Data API row limit cannot silently truncate ledger/expected totals.

The Overview consumes these same definitions and exposes their completeness next to charts.
Any FX revaluation presentation, comparison of whole-month historical snapshots,
and generation workflow must retain these timing and historical boundaries.

## Management Overview

- `/finance` is the admin analytics overview. Its recognized result, revenue,
  costs, monthly trend and direct/labor/overhead structure reuse Management P&L.
  The default is the last three calendar months through today; month and year-to-date
  selectors share the same scope with the project-performance comparison.
  Recognized analytics and cash/Forecast render in independent Suspense boundaries
  with isolated error states. A Forecast failure never suppresses recognized totals.
  Draft studios still see setup; Finance navigation and operational routes are unchanged.
- The presentation model keeps exact decimal amounts and existing historical FX.
  Available nonzero subtotals are marked incomplete; unreviewed/unknown zero is
  unavailable, while a reviewed zero remains zero. Months before recognition activation
  are unavailable, not zero. Partial periods identify the accounting-start boundary.
  Only sufficiently complete selected-period project results are ranked; incomplete
  projects have a separate group and no margin. Period coverage, labor source/missing
  period checks, project trips and FX retain their existing rules. Unallocated labor
  only affects the comparison when that pool or its corrections contributes in the
  selected period. Older project history does not invalidate a reviewed later period.
  Management Reports, recognition, coverage, allocation and audit workflows remain
  at their existing routes; Overview exposes contextual links, never their controls.
- Project Economics reads `get_finance_project_economics`, which shares the
  canonical management inputs and project coverage, and skips monthly
  confirmation evidence. The admin-only overview includes client projects with
  positive valued design contracts or time on submitted Worklog days. Contract
  value can be unavailable for tracked projects. All, Active and Completed select
  the population for the cards, chart and details. Archived projects with a
  preserved completion date count as completed. Canonical financial completeness
  checks still gate final margin.
- `/finance` emits `finance_overview_timing` runtime logs for the shell, cash
  and economics, with a random render ID, elapsed server milliseconds and
  outcome. `partial` cash denotes an unavailable payments or monthly detail.
  A started render without a terminal event can be compared with the hosting
  request outcome. The browser probe measures when each section is visible from
  the navigation start using two existing admin sessions in separate contexts.
  Run `pnpm exec tsx scripts/measure-finance-overview.ts <app-origin> <admin-a-state> <admin-b-state>`
  after rollout. The probe prints durations, outcomes and render IDs. Session
  files contain authentication credentials and stay out of version control.
- Cash/outlook is subordinate: current balances, next-30-day outflows, overdue
  payments, forecast minimum and first canonical negative closing point. Risk absence
  is never confirmed while the forecast has unresolved inputs. Account breakdown,
  cash flow detail and chart data are disclosures. Budget comparison stays in Planning.
- `get_finance_overview` reads the canonical forecast without refreshing coverage.
  It projects existing ledger views and that forecast into exact
  numeric summaries; it creates no financial sources or alternative timing rules.
  Summary breakdowns use the same RPC result and FX assumptions. Expected-item
  links filter by ID, so pagination cannot hide the selected obligation.
- Overview and Planning prepare with `prepare_finance_overview_fx_context`, resolve
  dated FX, then call `get_finance_overview_after_refresh`. Despite their compatibility
  names, both RPCs are read-only, as are `get_finance_overview_fx_context`,
  `calculate_finance_forecast` and `get_finance_overview`. Explicit snapshot saves
  retain their own schedule refresh; report reads never perform that mutation.
- Cash history uses original same-currency openings and frozen foreign opening
  valuations plus all stored reporting cash effects, including transfer legs, at
  daily closing precision. Missing legacy opening valuations make history
  unavailable until explicitly completed in Accounts. Forecast starts separately at today's assumed FX-valued
  recorded cash. A difference at the boundary is valuation, not a cash movement.
- Daily forecast points add only canonical dated remaining items. The low point
  includes starting cash and daily closing points; same-day cash ordering is not
  inferred. Report money remains decimal text through native `Intl.NumberFormat`
  string formatting, including cards, drilldowns, planning and chart tables.
  Account balances, Project Finance aggregates, opening valuations and movement valuations are selected as
  decimal text before Data API JSON parsing; bounded native inputs retain their
  existing domain types. The shared `formatFinanceAmount` uses Finance catalog minor
  units in every reporting surface, including numeric-only cards and chart tables;
  Intl currency defaults never determine Finance precision. Locale separators are preserved.
  SVG coordinates alone use JavaScript numbers. When minor units exceed the safe
  integer range at the catalog's currency precision, the plot is replaced by its open exact data table and flow bars
  are hidden while exact labels remain. Normal charts retain keyboard tooltips.
- Overview crops the existing daily projection at `upcomingThrough` (today + 30
  days, capped at the canonical horizon). Its final step carries the last canonical
  closing value to the window edge; it never recalculates cash. The canonical low
  point is shown separately with its full forecast horizon; first deficit uses the
  canonical base-currency projection before display rounding. Planning retains
  the full series. The Today boundary separates historical valuation from current
  assumed FX; Overview links preserve the report's horizon, scenario and FX rates.
- Actual flow comparison uses `finance_planning_actuals`, excluding opening cash
  and transfer principal. Fees remain operating, refunds/reversals remain signed,
  and financing/owner distributions remain separate. Net flow includes all those
  non-transfer classifications; it need not equal the FX-valued cash change.
- Receivables use established, agreed, fixed `outstanding_amount` across all dates,
  valued with the same assumptions; currency discovery includes receivables beyond
  the forecast horizon. Upcoming cash uses canonical dated remaining items through
  today + 30 days, capped at the selected forecast end. Contractual due dates stay
  visible even when a revised expected date controls cash timing.
- Category Budget/Forecast/Actual sums the canonical monthly comparisons over the
  selected horizon, sorted by absolute variance. A full-horizon budget/variance is
  unavailable unless every month has a baseline. Budget comparison and details stay
  in Planning; Overview links preserve scenario, horizon and rate values.
- Missing FX and forecast coverage keep affected summaries visibly incomplete.
  Overview uses contextual statuses and links to the owning workflows. Cash flow
  detail retains separate operating, financing and owner-distribution labels.
  No chart substitutes missing inputs with zero or hypothetical receipts.


## Business trips

`/finance/trips` is an admin-only operational workflow, reached through the Finance
manage menu. Project Finance shows linked trips and their reporting-currency cost
separately from contract income. Completed/archived projects remain reconcilable.

Trip detail is a single expense sheet: six persistent type rows show native-currency
Plan, Actual and Difference, with reporting equivalents secondarily. Plan amounts
open inline editors; actuals start from their type row and expand into individual
receipts. A single compatible unused plan is preselected; multiple candidates require
an explicit choice. Enter submits and Escape cancels without posting. Per-diem rate,
currency and calculation are inline; coverage/day overrides and optional cash timing
use the shared reduced-motion-aware disclosures. Summary payer totals and actionable
traveler balances stay beside this workflow. Calendar linkage is compact metadata
unless its lifecycle or project attribution needs attention. Trip metadata, advances
and deliberate plan removal retain dialogs.

- `finance_trips` stores destination, dates, optional same-studio Project, status
  and versioned metadata. `finance_trip_travelers` links same-studio Team identities
  and snapshots names. Removing a traveler only deactivates their participation;
  receipts and settlements survive. A Project link locks after the first financial
  entry. Metadata edits never revalue historical entries or update settlement labels.
  Calendar business-trip events link idempotently through `calendar_source_id`;
  `calendar_event_id` is the live same-studio FK, cleared on physical deletion.
  Event/participant writes synchronize title, inclusive Kyiv dates, destination
  (project city/country), note and active travelers. Project changes synchronize
  only before the first financial entry; afterward the financial project stays
  fixed and the UI explains divergence. Calendar-linked metadata cannot be edited
  through Finance. Finance status remains an explicit administrator decision.
  Eligible existing events are linked on migration and Finance finalization;
  Calendar never invents Finance setup. Employees can create operational Calendar
  events without gaining Finance access or creating financial entries.
- `finance_trip_entries` is immutable, preserving original amount/currency/date,
  payer, optional label/note, valuation provenance and ledger/plan links. Types are
  travel, accommodation, meals, local transport, visa/insurance and other. One
  outgoing `business_travel` reporting category is created when first used
  (or an existing matching custom Business travel category is reused); the
  internal types do not expand the global category catalog. Existing matched cash
  retains its original reporting classification and valuation.
- Plan and Actual are separate exact reporting totals. Plan uses current
  `resolveForecastAssumptions` rates and exact reporting-currency rounding through
  the shared project reference-value helper. Original plan amounts/currencies are
  immutable; new foreign plans store no historical FX valuation and require no
  account. Missing rates leave the estimate/variance incomplete rather than zero.
  Explicit per-currency manual assumptions use the same `fx_CODE` URL inputs as
  Forecast; actuals always retain their own historical valuation. The trip list
  and detail label Plan, Actual and Variance, and absent plans show a dash with an
  actionable planning cells. Only expenses contribute
  Actual; advances and reimbursements never contribute a second cost. Optional
  dated planned cash creates one tentative estimated expected item. Selecting a
  related plan when recording its actual retires that expectation atomically, while
  retaining the plan baseline. This completes one planned payment, not a partial
  budget drawdown. A paid plan can convert with its exact whole payment; existing
  allocations are explicitly released and rematched. Budget remains independent.
- Direct studio expenses record or match a whole, unallocated outgoing operating
  movement. An internal fully settled expected item consumes that payment through
  canonical allocation semantics. Contextual posting, matching, receipt insertion
  and plan replacement share one transaction and idempotent request audit. A failed
  match rolls back all cash. Refunds/reversals remain ledger operations; net trip
  cost follows their signed entries without overwriting the original receipt.
- Personal expenses create no cash. `finance_trip_balances` maintains stable
  outgoing/incoming expected identities per traveler/trip/original currency, because
  canonical matching requires the same currency. Signed balance = personal expenses
  − net advances − reimbursed allocations + returned allocations. Positive balances
  are reimbursements; negative balances are unused advances while planned/active,
  and become expected incoming returns when completed/cancelled. Completing a trip
  runs reconciliation. Returns use the existing `other_income` operating category;
  this is cash management, not expense recognition or statutory accounting.
- Advances use the same contextual ledger/matching path as direct payments, with
  the existing advance intent and an immutable trip link. Allocation histories,
  including partial reimbursement, release and cash corrections, drive remaining
  balances. Refund reversal explicitly rematches restored trip cash. Cash-owning
  trip allocations cannot be manually released and reused for another expense;
  correct the cash through the ledger. Derived expectation amounts/classification
  cannot be edited from generic Expected payments; those rows link back to the trip.
- Calendar cancellation, type change or deletion marks the source lifecycle.
  Without any financial entries the linked trip becomes cancelled. With entries,
  Finance status, obligations and all financial history remain untouched for
  explicit administrator reconciliation. Source UUID and financial records survive
  physical event deletion. Removed travelers remain historical identities.
- Cancelling a trip in Finance preserves existing expenses, plan commitments and settlements;
  it blocks new entries and confirms unused advance returns. A planned item can be
  explicitly reversed when unallocated. Personal expense corrections append a
  reasoned negative copy; a replacement is a new expense. No financial deletion API
  exists. Historical per-diem inputs remain on the original/correcting entries.
- `edit_finance_trip_entry` composes existing operations in one studio-locked,
  idempotent transaction. Plan edits append a correction and replacement without a
  user-entered reason; allocated/consumed plans remain protected. Personal expense
  edits require a reason and reconcile reimbursement through the existing receipt
  correction. Studio payment edits require confirmation and a reason, reverse the
  original cash at its historical valuation, then record the replacement. Adjusted
  or refunded payments keep the specialist payment workflow. A failed replacement
  rolls back the entire edit. The original actual retains its unique plan link and
  retired expectation; the immutable edit audit connects it to its replacement.
  No posted row is overwritten, and changes remain available in history.
- `private.finance_valuation` supplies the shared ledger/receipt valuation: exact
  PostgreSQL arithmetic and currency-catalog rounding, dated provider provenance
  or explicit manual rates. Cash-linked receipts may have unresolved reporting
  metadata; their net valuation follows ledger completion/correction, and unknown
  actuals/variance stay NULL. Personal receipts still require valuation and use the
  same historical resolver/rule. Plan reporting uses current assumptions independently. Original
  currencies are never overwritten. Report totals and detail values use decimal text,
  exact integer previews and complete paginated reads, not floating-point valuation.
- Per diem is daily rate × inclusive days × covered travelers. The form defaults
  to all active travelers, permits a selected subset and an explicit eligible-day
  override, and displays the live calculation. Immutable entry coverage references
  keep the selected identities even when Calendar participants later change. The
  database verifies active same-trip coverage, count, multiplication and precision;
  corrections copy the original coverage. Payer semantics are unchanged: one payer
  can cover multiple travelers. Legacy entries retain their original single-person
  calculation. There are no statutory rates. Receipt uploads are not introduced: the existing avatar upload path is not
  a private Finance document store.
- New tables are SELECT-only behind strict Finance-admin RLS. Guarded RPCs use the
  existing studio lock and immutable request audit; tenant-safe foreign keys protect
  all Project, traveler, expectation and movement references. Normal Team readers
  gain no Finance access. Browser forms retain request UUIDs across errors, and
  successful request recovery occurs before another FX lookup.

Sources: `src/lib/finance-trips.ts`, `src/data/queries/finance-trips.ts`,
`src/app/(app)/finance/trips/`, `src/components/finance/trips-workspace.tsx`,
`supabase/tests/finance_trips_rls.test.sql`, `tests/e2e/finance-trips.spec.ts`.

## Economic recognition and project profitability

- Confirmed design orders can define `finance_project_earning_milestones`, separately
  from payment schedules: named deliverable/optional configured stage, net amount
  or explicitly saved contract share, and delivery/required client acceptance.
  Admin-confirmed `finance_project_earning_events` preserve actual date, actor and
  recorded timestamp. Only the configured condition posts revenue through the
  canonical recognition core; task completion, internal review, advances and
  payment dates never fulfill it. Definitions freeze on any fulfillment event.
  Append-only attempts expose inactive/before-boundary accounting, stale terms,
  manual-history overlap and unresolved FX. Explicit retry never replays a reversed
  event. Mistaken unposted evidence can be closed with an immutable, reasoned void
  event; the inactive definition and original event remain, while posted history
  requires the existing correction/reversal path. Ledger earning ownership follows controlled corrections/reversals;
  milestone-owned orders reject ordinary manual alternative recognition paths.
  Contract reductions cannot undercut recognized net revenue. Existing manual
  history requires controlled reconciliation, never automatic milestone matching.
  Order details expose earned/unearned net values alongside existing contract/cash
  information. Reports disclose unconfigured/partial plans and exceptions rather
  than treating absent recognition as confirmed zero. Configured earning plans
  must be complete for final profitability; absence of a plan does not invalidate
  legacy manually reviewed history. No activation or historical backfill is
  implicit.
- Calculations, immutable recognition, and completeness are separate. Reports,
  project results and overview read supported source calculations before posting
  is enabled; absent evidence remains unknown. `enable_finance_recognition` accepts
  no accounting date: first enablement records `recognition_enabled_at` and retains
  the month field for compatibility. Existing active studios keep their original
  boundary and history. New earning/trip/receipt events must be recorded after
  enablement and have eligible economic dates; continuous service accrues only
  from the enablement day. Enabling never drains older events. Day-granular payroll
  spanning a new mid-month boundary remains calculated; automatic ledger posting
  begins with an eligible full payroll period. Corrections/reversals remain guarded.
  Migrations never enable a studio or rewrite financial records.

- `finance_recognition_entries` is an append-only economic book. Guarded RPCs
  confirm completed project services, supervision/contractor income and incurred
  direct/studio expenses from typed tenant-safe source references and snapshots.
  Economic date/service period determine the report; schedules, draft expectations,
  task completion, cash payment and settlement do not recognize results. Existing
  net/VAT/gross source semantics remain intact. Operating result is recognized
  revenue minus direct cost, confirmed labor and studio operating expense.
  Financing, draws, contributions, transfer principal and openings are excluded.
- A source retains ownership after recognition: changing its consumed financial
  terms or pairing the same standalone cash cost with a second expense source is
  guarded. Partial service recognition and known labor component deltas are
  allowed. Technical corrections append exact inverses and replacements; economic
  cancellation appends a dated contra at cumulative proportional original valuation,
  including exact VAT/reporting residuals and deferred FX family mirrors.
  `finance_recognized_actuals` excludes technical reversals and their parents.
- Recognition freezes native amounts, reporting amount and dated FX provenance.
  Missing FX remains unresolved; explicit valuation fills only absent fields,
  including exact family refund residuals. Later settlement/cash FX is separate.
  Display currency uses historical valuation dates and never changes native facts
  or silently rerates past economic results at today's rate.
- `finance_report_coverage` records reviewed month/project coverage,
  including explicit absence of costs. Later economic facts or project labor
  attribution changes invalidate the affected reviewed classification until a
  new coverage revision; stored history remains intact. Coverage, missing sources/FX, unknown
  payroll components and incomplete history remain visible; no records is not a
  confirmed zero. Reports use one stable `get_finance_management_reporting` read
  boundary, shared exact-decimal models, filters/currency/version for UI and CSV.
  Changed sources reject stale CSV with 409 rather than exporting a different report.
- Management P&L separates recognized book amounts from preliminary incurred costs:
  eligible daily labor allocations plus dated studio remainder, outstanding configured
  service-accrual deltas. Pending trip history retains its explicit confirmation
  flow and exceptions; new trip costs use existing recognition. No payment expectations,
  budgets or future labor capacity enter this preliminary result. Missing source/FX
  values remain explicit; provisional amounts never post ledger or allocation rows.
- Monthly source checks derive managed coverage from earning plans/events, payroll
  source and work-tracking calculations, recurring occurrence/policy recognition,
  receipt-backed expenses, trips and historical FX. Empty categories remain manual
  completeness, never inferred zero. Project final-margin checks remain separate;
  studio-month approval does not require project completion.
- `finance_month_confirmations` stores immutable, revisioned source/result snapshots.
  `confirm_finance_month` uses the Finance settings lock, source digest, revision and
  request identity; it requires a closed post-activation month, no source exceptions,
  and one explicit external/manual completeness approval. It also appends studio
  coverage for existing processing-history protections. Matching approved evidence
  derives confirmed status automatically; late evidence/valuation/allocation changes
  require a new approval and retain every previous snapshot. There is no source that
  independently proves external completeness, so initial month approval stays explicit.
- Newly saved payroll terms default omitted deductions and employer costs to known
  zero. Net deductions may be intentionally unknown; Gross requires known
  deductions to derive payout. Employer cost can be explicitly unknown in either
  basis. Existing null terms and historical cost revisions retain their meaning;
  saving terms does not rewrite consumed payroll or recognition history.
- Labor confirmation snapshots Payroll's known service-period cost: net payout
  plus fixed deductions and employer cost; gross basis plus employer cost without
  adding deductions twice. Salary bonuses remain distinct from contractor income.
  Unknown/estimated components are disclosed; later confirmed components add only
  their remaining delta. Consumed terms stay protected even if an earned flag is
  cleared. Reconciliation cancels/replaces economic facts and allocations atomically.
- Automatic labor setup defaults to today and uses one settings flow (see the
  [input and control audit](finance-labor-setup.md)). A current
  read-only cost preview binds the save to payroll, Worklog, leave, capacity and
  allocation evidence; it never posts costs or creates revisions. Existing dated
  capacity is reused without adding a revision. Without an applicable dated
  revision, calculations use the studio's standard workday and Monday–Friday
  for every source date, including historical periods; no separate Finance
  schedule or artificial start date is required. Employee and dated schedule
  exceptions override that baseline. Historical capacity dates are
  independent of the forward-only posting boundary. Completed daily Work Tracking
  reports accrue provisional project cost against the full month's known payroll
  cost and scheduled capacity; leave, unused capacity and internal work stay at
  studio level. Taskless internal minutes normalize daily shares too. Missing
  reports remain distinct from completed zero-hour days. Project Result shows
  provisional amounts separately from recognized P&L. Work-log, payroll, capacity,
  studio day-off and approved-leave changes schedule refresh; the daily worker
  retries and finalizes closed periods through guarded recognition/allocation.
  Provisional values never create recognized entries or allocation revisions;
  finalization replaces provisional presentation. Report/export loaders and Worklog
  or review-timer reads never schedule Finance workers. Only authenticated business
  mutations and cron-secret-protected worker routes trigger processing. Operational
  timer synchronization can still update Worklog evidence. Manual ownership, reviewed
  history, dated FX and append-only corrections retain their existing guards.
- Labor setup in Reports reads Finance salary conditions and asks only about
  unresolved recurring payroll obligations before automation runs. Explicit
  cash-versus-separate choices protect against duplicate expense recognition;
  category membership alone cannot prove that a payment is already included in
  salary cost. Saved decisions are reused while their source evidence matches.
  Source review and activation-date edits do not create duplicate capacity rows.
  Approved leave, studio days off and employment dates remain shared
  calculation inputs; the legacy workday setter remains current/future-only.
  When an imported membership has no Finance transition events at all, its
  explicit HR join/removal dates supply the original baseline semantics without
  writing snapshots. Existing transition history always wins; unknown join dates
  and gaps in an existing history remain unavailable. Payroll category identities
  and schedules previously classified as payroll cash determine dependencies;
  unrelated recurring revisions and category display names preserve review.
  Source classifications and their term evidence are retained in the existing
  configuration-request audit. Worklog internal activities automatically remain
  studio costs. A legacy internal-project exclusion is optional at activation;
  existing designations are preserved, and project names never infer one.
  Relevant recurring sources use the same review gate for calculations and new
  recognition, even before labor automation exists; unrelated services remain
  independent. Already-recognized separate expenses cannot silently become
  payroll cash plans, and the setup exposes that history constraint.
  Payroll-covered payment terms stay in cash planning and cannot create a second
  recognized expense. Changed payroll evidence requires renewed review; already
  recognized expenses require an explicit correction before reclassification.
  Provisional studio cost includes elapsed employed-day capacity even without a
  Worklog; today's capacity still requires submission or approved absence. Only
  submitted project time is attributed; the rest stays at studio level. Future
  and pre-activation capacity remain excluded. Eligible closed pending payroll
  shows only its unrecognized known-cost delta, separately from recognized costs;
  reading this projection never posts entries or changes worker status.
  Missing labor FX supports explicit dated valuation through recalculation.
- `get_finance_historical_labor_reporting` retains the closed-period read contract;
  `get_finance_calculated_labor_reporting` reuses its common salary/Worklog/capacity
  engine for closed and elapsed current periods, without requiring automation.
  Synthetic missing occurrences never create payables, ledger entries or jobs.
  Period-correct salary, employment, leave, FX and minor-unit rules remain shared.
  Missing/ambiguous salary and capacity, incomplete payroll components and project
  time remain explicit. Known unattributed salary stays at studio level. Only the
  unrecognized native delta is calculated; existing pools retain their original FX.
- Closed labor periods can reuse prepared Worklog, capacity, leave and project
  scope evidence. The private database job `studioflow-finance-labor-period-work`
  backfills and refreshes canonical periods in batches, including inferred periods.
  Worklog mutations change the affected employee-month revisions in the same
  transaction. Shared calendar, capacity, employment and project membership
  changes update a studio revision. Reports use live evidence when a row is absent
  or its inputs have changed. Open periods and capacity previews also use live
  evidence. Payroll, recognition and FX use their canonical sources on every read.
  The prepared rows can be rebuilt independently of the recognition worker.
- `get_finance_source_calculations` reads confirmed contractual earning events,
  service-policy coverage, actual receipts and net trip actuals. It never treats
  contracts, payment timing, tasks or plans as evidence of earned revenue/receipt.
  Recognition/correction history owns each source; calculated rows exclude it or
  subtract its service-period delta. Confirmed source FX is retained; missing dated
  FX stays unavailable. Reports, CSV and Project Economics use this shared pending
  source set instead of adding worker previews a second time. Calculated pending
  sources cannot certify a final project margin.
- Month completeness is inspectable and explicitly reviewable independently of
  posting. Digests include source calculations and salary evidence. Only exact,
  conflict-free evidence can satisfy an unprocessed-source check; unknown inputs,
  missing FX and external completeness still require resolution/approval. No read
  or calculation creates a confirmation or an assertion of zero cost.

- Fixed, agreed recurring operating services default to service-period recognition
  in the payment editor, using existing Phase 3 immutable service policies and workers.
  Monthly coverage follows the obligation period; payment month offset/day affect
  only cash timing. Amount, currency, category and future versions come from the
  schedule. A partial initial month limits eligible service days without shifting
  later calendar months. Stable annual/quarterly coverage starts at the original
  schedule service period and rolls by its recurrence; payout day/offset never
  establish coverage. Explicit contractual starts override that default. Revisions
  default to the next service cycle. Cadence changes and off-cycle revisions need
  coverage clarification; unaligned periods cannot accrue automatically.
  Configuration is independent of ledger activation. New policies store business
  `coverage_from` separately from posting eligibility; legacy policies retain their
  original cutoff when coverage was not explicitly established. Calculations can
  cover confirmed historical service; posting remains forward-only. Existing
  custom/manual policies and their service anchors are preserved; ordinary
  revisions reuse them. Protected history and overlapping previous service
  coverage remain explicit conflicts. Calendar-month accrual retains cumulative
  service-day truncation; legacy completion policies wait for service end.
  Explicit event/manual obligations retain delivery-based recognition. Other
  payment/invoice status alone is not service evidence. Schedule category edits
  append future revisions; correcting the original protected classification is
  not supported by the schedule editor.

- Expected/project expenses and eligible standalone outgoing records confirm
  actual receipt in their original workspace. Immutable receipt evidence owns
  a canonical net/VAT/gross source at the actual economic date before or after
  enablement. Source confirmation retains validated FX; only eligible new receipts
  post recognition. The shared
  recognition core retains source caps, tenant/category/project guards and FX;
  payroll-covered obligations and trip-owned sources remain excluded. Recurring
  policies and receipts block alternative recognition paths. Corrections retain
  ownership and stop automatic restoration; reviewed periods need explicit admin
  approval. `/api/finance/automatic-expenses` durably drains service accruals,
  missing dated valuations, recoverable pending earning events and missed actual
  trip expenses. Processing rechecks eligibility under the Finance lock, keeps
  original economic dates and never replays reversed recognition. Permanent
  earning conflicts retain their admin diagnostics and explicit correction paths.
  Post-response refresh accelerates source changes.
- `finance_labor_allocation_revisions/items` hold manual or automatic attribution
  of confirmed labor in studio reporting currency, with source, revision, author
  and reason. Exact database caps serialize under the Finance lock. Latest amounts
  affect project cost without adding studio expense; unallocated cost remains in
  studio P&L. All revisions, including cleared/cancelled sources, stay inspectable.
  Manual allocations describe management estimates; automatic allocations use
  eligible reported project minutes and expected daily capacity.
- Existing admin-posted trip `expense` is the sole economic source. Studio cash
  payment, personal expense reimbursement, advance, balance return and settlement
  do not create second costs. New actuals after activation capture automatically;
  eligible existing expenses reconcile automatically within recognition bounds;
  reviewed expense periods retain explicit admin confirmation. Refunds/corrections use
  source-owned signed effects and original cost FX; Calendar still owns trip
  dates/participants. Trip balance expectations cannot become generic P&L sources.
- `finance_project_cash_revisions/items` explicitly attribute incoming operating
  receipts/advances to projects, separately from settlement. Input shares are
  remaining native principal; stored raw shares preserve active refund parts.
  `finance_project_refund_items` records project-specific returned parts. Caps,
  currency precision, corrections and reversals are atomic; matching alone does
  not change attribution. Received gross cash, matched payments, agreed net/gross
  terms and recognized income are separate metrics. Historical attribution is
  inspectable, including fully refunded receipts and empty revisions.
- `finance_project_cost_estimates` appends four nullable native amounts: direct
  and labor budgets, remaining direct and labor estimates, date, reason and frozen
  FX. Explicit zero is distinct from unknown. `source_digest` captures the reviewed
  economic cost/allocation boundary; changed costs or an estimate dated before
  existing costs require explicit reconfirmation. Legacy null digests remain
  unverified. Final margin requires finite agreed revenue, complete history/coverage,
  known remaining costs and valuations; monthly supervision is not a finite price.
  Recognized revenue retains historical FX; only remaining agreed services use an
  explicitly dated reference assumption. Overhead is never distributed implicitly.
- Project period/lifetime results use the same recognition book and labor amounts.
  Trip cost is a subset of direct cost. A bridge exposes studio overhead and
  unallocated labor between summed project results and studio P&L. Every new table
  and report RPC is admin-only through canonical membership, RLS/grants and explicit
  tenant checks. Writes retain request UUIDs and the existing serialization boundary.

## Frozen-base Forecast scenarios

- Existing snapshots optionally store `native_inputs` version 2: native balances,
  remaining expected amounts/versions/occurrence IDs, FX, categories, budget refs,
  actuals, issues and as-of. Legacy snapshots stay readable for history; their
  missing native inputs are never reconstructed. Explicit snapshot capture alone
  maintains real recurring coverage. Opening/evaluating scenario mode is read-only.
- `finance_forecast_scenarios` and immutable `finance_forecast_scenario_revisions`
  persist names, frozen base IDs, explicit assumptions, reasons and actors. Supported
  assumptions delay a specific income, change a future expense, add once/monthly
  costs, potential-order payment schedules and flat currency rates. Names imply no
  coefficients or probabilities. Assumptions do not edit agreements, Payroll,
  expected items, ledger or real recurring occurrences. CRM inclusion is deferred.
- `private.project_finance_forecast_inputs` is the shared base/scenario projector.
  It retains remaining amounts after partial settlement, source identities,
  recurring deduplication, stale/undated diagnostics and cash-budget comparison.
  Scenario recurrence exists only in captured JSON. Six/twelve month views cover
  the current partial month plus five/eleven; daily closing minimum and first
  deficit include starting cash. Missing native monetary FX makes these risk
  metrics unresolved (`riskIncomplete`, null minimum/deficit and no daily series);
  UI/CSV never describe unvalued sums as zero. Date-only sources imply no intraday ordering.
- Base data updates leave saved scenarios unchanged. New capture and explicit
  rebase show added/changed/missing sources and cash/FX differences; invalid source
  assumptions require repair before confirmation. Comparison uses one base/as-of.
  Shared display currency is dated at that frozen as-of; missing display FX leaves
  totals unresolved. Server CSV uses the same report/version/filters and denies
  employee access or stale exports. Guarded RPCs validate all native money,
  categories, dates, tenant references and request/revision conflicts atomically.

## Canonical sources

- `src/app/(app)/finance/`, `src/components/finance/finance-workspace.tsx`
- `src/data/queries/finance.ts`, `src/lib/finance.ts`
- `supabase/migrations/20260916200241_finance_foundation.sql`
- `supabase/tests/finance_foundation_rls.test.sql`
- `supabase/migrations/20260916221929_finance_actual_movements.sql`
- `supabase/tests/finance_movements_rls.test.sql`
- `src/lib/finance-movements.ts`, `src/lib/finance-fx.ts`
- `src/lib/finance-planning.ts`, `src/components/finance/expected-workspace.tsx`
- `supabase/migrations/20260916233308_finance_expected_settlement.sql`
- `supabase/tests/finance_settlement_rls.test.sql`
- Finance domain/action/migration tests and `tests/e2e/finance-foundation.spec.ts`
- `supabase/migrations/20260917114733_finance_project_agreements.sql`
- `src/lib/finance-projects.ts`, `src/components/finance/project-finance-section.tsx`
- `src/app/(app)/finance/project-actions.ts`
- `supabase/tests/finance_projects_rls.test.sql`, `tests/e2e/finance-projects.spec.ts`
- `src/components/finance/project-value-builder.tsx`, `src/lib/finance-project-plan.ts`
- `supabase/migrations/20260921184630_finance_project_payment_builder.sql`
- `supabase/tests/finance_project_plan_rls.test.sql`, `tests/e2e/finance-project-builder.spec.ts`
- `supabase/migrations/20260929112931_finance_project_vat_net_gross.sql`
- `supabase/migrations/20260929121100_finance_project_vat_reallocation_baseline.sql`
- `supabase/migrations/20260929122842_finance_project_vat_schedule_rounding.sql`
- `supabase/tests/finance_project_vat.test.sql`, `tests/e2e/finance-project-vat.spec.ts`

- `supabase/migrations/20260917141123_finance_compensation_recurring.sql`
- `supabase/migrations/20260917142641_finance_schedule_lifecycle_guards.sql`
- `supabase/migrations/20260917182151_finance_automatic_schedule_occurrences.sql`
- `supabase/migrations/20260920211341_finance_recurring_groups.sql`
- `src/lib/finance-schedules.ts`, `src/components/finance/schedules-workspace.tsx`
- `src/components/finance/payroll-setup.tsx`, `tests/e2e/finance-payroll-setup.spec.ts`
- `supabase/tests/finance_recurring_groups_rls.test.sql`
- `supabase/tests/finance_schedules_rls.test.sql`, `tests/e2e/finance-schedules.spec.ts`

- `src/lib/finance-forecast.ts`, `src/data/queries/finance-forecast.ts`
- `src/components/finance/cash-planning-workspace.tsx`
- `supabase/migrations/20260917170558_finance_budget_forecast.sql`
- `supabase/migrations/20260917171353_finance_forecast_capture_boundary.sql`
- `supabase/tests/finance_forecast_rls.test.sql`, `tests/e2e/finance-forecast.spec.ts`

- `src/lib/finance-overview.ts`, `src/data/queries/finance-overview.ts`
- `src/components/finance/finance-overview.tsx`, `src/components/finance/cash-chart.tsx`
- `supabase/migrations/20260920112753_finance_overview.sql`
- `supabase/tests/finance_overview_rls.test.sql`, `tests/e2e/finance-overview.spec.ts`

- `supabase/migrations/20260920121044_finance_opening_valuation.sql`
- `supabase/tests/finance_opening_valuation_rls.test.sql`, `tests/e2e/finance-opening-valuation.spec.ts`
