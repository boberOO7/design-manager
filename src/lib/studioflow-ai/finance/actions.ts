import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getKyivDateOnly } from "@/lib/validation/project";
import { defaultFinanceReportingSource, resolveFinanceFx } from "@/lib/finance-fx";
import { financeAmountText, financeAmountUnits } from "@/lib/finance";
import { indicativeFinanceConversion } from "@/lib/finance-fx-preview";
import { defineDomainAction, type DomainActor, type DomainJson, type DomainPreview } from "../domain-tools";
import { MCP_FINANCE_WRITE_SCOPE } from "../scopes";

const amount = z.string().trim().regex(/^\d{1,10}(?:[.,]\d{1,4})?$/)
  .transform((value) => value.replace(",", "."))
  .refine((value) => Number(value) > 0 && Number(value) <= 9_999_999_999.9999);
const futureDateSafe = z.iso.date();
const id = z.uuid();
const sensitiveCategoryKeys = ["salary", "employee_bonus", "employer_costs"] as const;
type FinanceExecutionContext = { intentId: string; origin: string; snapshot?: DomainJson };

function moneyUnits(value: string) {
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = (negative ? value.slice(1) : value).split(".");
  const units = BigInt(whole) * BigInt(10_000) + BigInt(fraction.padEnd(4, "0"));
  return negative ? -units : units;
}

function moneyText(value: bigint) {
  const negative = value < BigInt(0);
  const absolute = negative ? -value : value;
  return `${negative ? "-" : ""}${absolute / BigInt(10_000)}.${String(absolute % BigInt(10_000)).padStart(4, "0")}`;
}

const movementRequest = z.strictObject({
  kind: z.enum(["incoming", "outgoing"]),
  date: futureDateSafe,
  accountId: id,
  amount,
  categoryId: id,
  description: z.string().trim().max(2000).default(""),
  projectReceiptSplits: z.array(z.strictObject({ projectId: id, amount })).max(100).optional(),
}).superRefine((value, context) => {
  if (!value.projectReceiptSplits) return;
  if (value.kind !== "incoming") context.addIssue({ code: "custom", message: "Project attribution requires an incoming receipt." });
  if (new Set(value.projectReceiptSplits.map((split) => split.projectId)).size !== value.projectReceiptSplits.length) {
    context.addIssue({ code: "custom", message: "A project can appear only once." });
  }
  const total = value.projectReceiptSplits.reduce((sum, split) => sum + moneyUnits(split.amount), BigInt(0));
  if (total > moneyUnits(value.amount)) context.addIssue({ code: "custom", message: "Project attribution cannot exceed the receipt amount." });
});

const transferRequest = z.strictObject({
  date: futureDateSafe,
  sourceAccountId: id,
  destinationAccountId: id,
  amount,
  receivedAmount: amount,
  fee: z.string().trim().regex(/^\d{1,10}(?:[.,]\d{1,4})?$/).transform((value) => value.replace(",", "."))
    .refine((value) => Number(value) >= 0 && Number(value) <= 9_999_999_999.9999).default("0"),
}).refine((value) => value.sourceAccountId !== value.destinationAccountId);

const expectedItemRequest = z.strictObject({
  id: id.optional(),
  version: z.number().int().min(0).default(0),
  direction: z.enum(["incoming", "outgoing"]),
  amount,
  currency: z.string().regex(/^[A-Z]{3}$/),
  categoryId: id,
  description: z.string().trim().max(2000).default(""),
  dueDate: z.union([z.iso.date(), z.literal("")]).default(""),
  expectedDate: z.union([z.iso.date(), z.literal("")]).default(""),
  commitment: z.enum(["tentative", "agreed", "cancelled"]),
  certainty: z.enum(["fixed", "estimated"]),
  established: z.boolean().default(false),
}).superRefine((value, context) => {
  if (value.established && (value.commitment !== "agreed" || value.certainty !== "fixed")) {
    context.addIssue({ code: "custom", path: ["established"], message: "Only fixed agreed payments can be established." });
  }
  if (value.commitment === "cancelled" && !value.id) {
    context.addIssue({ code: "custom", path: ["id"], message: "Only an existing expected payment can be cancelled." });
  }
});

const settlementRequest = z.strictObject({
  expectedItemId: id,
  accountId: id,
  date: futureDateSafe,
  amount,
  allocationAmount: amount.optional(),
  settlementFxMode: z.enum(["nbu", "manual"]).optional(),
  settlementManualRate: z.string().trim().optional(),
  categoryId: id,
  description: z.string().trim().max(2000).default(""),
});

const movementSnapshotSchema = z.strictObject({
  kind: z.enum(["incoming", "outgoing"]),
  date: z.iso.date(),
  amount,
  accountId: id,
  accountName: z.string(),
  accountCurrency: z.string(),
  currentAccountBalance: z.string(),
  baseCurrency: z.string(),
  categoryId: id,
  categoryName: z.string(),
  categoryNature: z.string(),
  fx: z.json(),
  projectAttributions: z.array(z.strictObject({ projectId: id, name: z.string(), amount })),
});

function assertFinanceAdmin(actor: DomainActor) {
  if (!actor.isAdmin) throw new Error("Finance access is limited to studio administrators.");
}

function assertValidDay(value: string, cutoverDate: string) {
  if (value < cutoverDate || value > getKyivDateOnly()) throw new Error("The finance date is outside the allowed period.");
}

function moneyPreview(value: string, currency: string) {
  return `${value} ${currency}`;
}

async function readMovementContext(actor: DomainActor, accountId: string, categoryId: string, direction: "incoming" | "outgoing", date: string) {
  const client = await createClient();
  const [settings, account, category, balances] = await Promise.all([
    client.from("finance_settings").select("base_currency,cutover_date,finalized_at").eq("studio_id", actor.studioId).maybeSingle(),
    client.from("finance_accounts").select("id,name,currency,archived_at").eq("studio_id", actor.studioId).eq("id", accountId).maybeSingle(),
    client.from("finance_categories").select("id,name,direction,nature,default_key,archived_at").eq("studio_id", actor.studioId).eq("id", categoryId).maybeSingle(),
    client.from("finance_account_balances").select("recorded_balance,currency").eq("studio_id", actor.studioId).eq("id", accountId).maybeSingle(),
  ]);
  if (settings.error || account.error || category.error || balances.error) {
    throw new Error("Finance transaction details are unavailable.", { cause: settings.error ?? account.error ?? category.error ?? balances.error });
  }
  if (!settings.data?.finalized_at || !settings.data.base_currency || !account.data || account.data.archived_at || !category.data || category.data.archived_at
    || category.data.direction !== direction || sensitiveCategoryKeys.includes(category.data.default_key as typeof sensitiveCategoryKeys[number])) {
    throw new Error("The selected finance account or category is unavailable.");
  }
  const financeSettings = settings.data;
  assertValidDay(date, financeSettings.cutover_date);
  const fx = await resolveFinanceFx(account.data.currency, financeSettings.base_currency, date, defaultFinanceReportingSource, "");
  const balance = balances.data;
  if (!balance || !balance.currency || balance.currency !== account.data.currency) throw new Error("Finance account balance is unavailable.");
  const currencies = await client.from("finance_currencies").select("code,minor_units")
    .in("code", [account.data.currency, financeSettings.base_currency]);
  if (currencies.error) throw new Error("Finance currency precision is unavailable.", { cause: currencies.error });
  const accountDigits = currencies.data?.find((currency) => currency.code === account.data?.currency)?.minor_units;
  const baseCurrencyDigits = currencies.data?.find((currency) => currency.code === financeSettings.base_currency)?.minor_units;
  if (accountDigits === undefined) throw new Error("Finance currency precision is unavailable.");
  return { client, settings: financeSettings, account: account.data, category: category.data, fx, balance, accountDigits, baseCurrencyDigits };
}

async function prepareMovement(request: z.infer<typeof movementRequest>, actor: DomainActor): Promise<DomainPreview> {
  assertFinanceAdmin(actor);
  const { account, category, settings, fx, balance, accountDigits, baseCurrencyDigits } = await readMovementContext(actor, request.accountId, request.categoryId, request.kind, request.date);
  let projectAttributions: Array<{ projectId: string; name: string; amount: string }> = [];
  if (request.projectReceiptSplits?.length) {
    if (category.nature !== "operating") throw new Error("Project attribution requires an operating receipt.");
    const client = await createClient();
    const projects = await client.from("projects").select("id,name").eq("studio_id", actor.studioId)
      .in("id", request.projectReceiptSplits.map((split) => split.projectId));
    if (projects.error || !projects.data || projects.data.length !== request.projectReceiptSplits.length) {
      throw new Error("One or more selected projects are unavailable.", { cause: projects.error });
    }
    const projectNames = new Map(projects.data.map((project) => [project.id, project.name]));
    projectAttributions = request.projectReceiptSplits.map((split) => {
      const name = projectNames.get(split.projectId);
      if (!name) throw new Error("One or more selected projects are unavailable.");
      return { ...split, name };
    });
  }
  const snapshot = {
    kind: request.kind,
    date: request.date,
    amount: request.amount,
    accountId: account.id,
    accountName: account.name,
    accountCurrency: account.currency,
    currentAccountBalance: String(balance.recorded_balance),
    baseCurrency: settings.base_currency,
    categoryId: category.id,
    categoryName: category.name,
    categoryNature: category.nature,
    fx,
    projectAttributions,
  };
  const currentBalance = moneyUnits(String(balance.recorded_balance));
  const movementAmount = moneyUnits(request.amount);
  const projectedBalance = currentBalance + (request.kind === "incoming" ? movementAmount : -movementAmount);
  const reportingAmount = baseCurrencyDigits === undefined
    ? null
    : indicativeFinanceConversion(request.amount, fx.rate, accountDigits, baseCurrencyDigits);
  return {
    summary: `Record ${request.kind === "incoming" ? "an incoming payment" : "an expense"}`,
    fields: [
      { label: "Type", value: request.kind === "incoming" ? "Incoming payment" : "Expense" },
      { label: "Amount", value: moneyPreview(request.amount, account.currency) },
      { label: "Account", value: account.name },
      { label: "Category", value: category.name },
      { label: "Date", value: request.date },
      ...(request.description ? [{ label: "Description", value: request.description }] : []),
      { label: "Reporting currency", value: settings.base_currency },
      { label: "Exchange rate", value: `${fx.rate} (${fx.source}, ${fx.effectiveDate})` },
      ...(reportingAmount ? [{ label: "Reporting amount (indicative)", value: moneyPreview(reportingAmount, settings.base_currency) }] : []),
      ...(projectAttributions.length ? [{ label: "Project attribution", value: projectAttributions.map((item) => `${item.name} (${item.projectId}): ${item.amount} ${account.currency}`).join("; ") }] : []),
      { label: "Current account balance", value: moneyPreview(String(balance.recorded_balance), account.currency) },
      { label: "Balance after this entry", value: moneyPreview(moneyText(projectedBalance), account.currency) },
    ],
    snapshot,
  };
}

async function executeMovement(request: z.infer<typeof movementRequest>, actor: DomainActor, context: FinanceExecutionContext) {
  assertFinanceAdmin(actor);
  const snapshot = movementSnapshotSchema.parse(context.snapshot);
  const client = await createClient();
  const payload = {
    kind: request.kind,
    nature: snapshot.categoryNature,
    date: request.date,
    accountId: request.accountId,
    amount: request.amount,
    category: snapshot.categoryName,
    categoryId: request.categoryId,
    description: request.description,
    fee: "0",
    fx: snapshot.fx,
    ...(request.projectReceiptSplits ? { projectReceiptSplits: request.projectReceiptSplits } : {}),
  };
  const { data, error } = await client.rpc("record_mcp_finance_movement", {
    p_studio_id: actor.studioId,
    p_request_id: context.intentId,
    p_input: z.json().parse(payload),
  });
  if (error || !data) return { status: "failed" as const };
  return { status: "completed" as const, result: { id: data, kind: request.kind } as DomainJson };
}

async function prepareExpectedItem(request: z.infer<typeof expectedItemRequest>, actor: DomainActor): Promise<DomainPreview> {
  assertFinanceAdmin(actor);
  const client = await createClient();
  const [settings, category, prior] = await Promise.all([
    client.from("finance_settings").select("base_currency,cutover_date,finalized_at").eq("studio_id", actor.studioId).maybeSingle(),
    client.from("finance_categories").select("id,name,direction,nature,default_key,archived_at").eq("studio_id", actor.studioId).eq("id", request.categoryId).maybeSingle(),
    request.id ? client.from("finance_mcp_expected_balances").select("id,version,amount,currency,direction,category_id,description,due_date,expected_payment_date,remaining_amount,settled_amount,commitment,certainty,is_established,project_id")
      .eq("studio_id", actor.studioId).eq("id", request.id).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  if (settings.error || category.error || prior.error) throw new Error("Finance expected payment details are unavailable.", { cause: settings.error ?? category.error ?? prior.error });
  if (!settings.data?.finalized_at || !category.data || category.data.archived_at || category.data.direction !== request.direction
    || category.data.default_key && sensitiveCategoryKeys.includes(category.data.default_key as typeof sensitiveCategoryKeys[number])) {
    throw new Error("The selected finance category is unavailable.");
  }
  if (request.id && (!prior.data || prior.data.version !== request.version)) throw new Error("The expected payment changed. Prepare a new action.");
  if (prior.data && moneyUnits(String(prior.data.settled_amount ?? 0)) > moneyUnits(request.amount)) {
    throw new Error("The amount cannot be less than the amount already settled.");
  }
  if (request.commitment === "cancelled" && prior.data?.project_id) {
    throw new Error("Project-linked payments require the dedicated cancellation workflow.");
  }
  const snapshot = {
    id: request.id ?? null,
    version: prior.data?.version ?? 0,
    currentRemaining: prior.data ? String(prior.data.remaining_amount) : null,
    categoryId: category.data.id,
    categoryDirection: category.data.direction,
    categoryNature: category.data.nature,
    categoryName: category.data.name,
    currency: request.currency,
  };
  return {
    summary: request.commitment === "cancelled" ? "Cancel an expected finance payment"
      : request.id ? "Edit an expected finance payment" : "Create an expected finance payment",
    fields: [
      { label: "Direction", value: request.direction === "incoming" ? "Incoming" : "Outgoing" },
      { label: "Amount", value: moneyPreview(request.amount, request.currency) },
      { label: "Category", value: category.data.name },
      { label: "Due date", value: request.dueDate || "Not set" },
      { label: "Expected date", value: request.expectedDate || "Not set" },
      { label: "Commitment", value: request.commitment },
      { label: "Certainty", value: request.certainty },
      { label: "Established", value: request.established ? "Yes" : "No" },
      { label: "Description", value: request.description || "None" },
      ...(prior.data ? [{ label: "Already settled", value: moneyPreview(String(prior.data.settled_amount ?? 0), prior.data.currency ?? request.currency) }] : []),
    ],
    snapshot,
  };
}

async function executeExpectedItem(request: z.infer<typeof expectedItemRequest>, actor: DomainActor, context: FinanceExecutionContext) {
  assertFinanceAdmin(actor);
  const snapshot = z.record(z.string(), z.unknown()).parse(context.snapshot);
  const client = await createClient();
  const { data, error } = await client.rpc("save_mcp_finance_expected_item", {
    p_studio_id: actor.studioId,
    p_request_id: context.intentId,
    p_input: {
      id: request.id ?? "",
      version: request.version,
      direction: request.direction,
      amount: request.amount,
      currency: request.currency,
      categoryId: request.categoryId,
      description: request.description,
      dueDate: request.dueDate,
      expectedDate: request.expectedDate,
      commitment: request.commitment,
      certainty: request.certainty,
      established: request.established,
    } as DomainJson,
  });
  if (error || !data) return { status: "failed" as const };
  return { status: "completed" as const, result: { id: data, version: Number(snapshot.version ?? 0) + 1 } as DomainJson };
}

const projectCancellationRequest = z.strictObject({
  itemId: id,
  version: z.number().int().min(0),
  reason: z.string().trim().min(1).max(2000),
  retainSettlement: z.boolean().default(false),
});

async function prepareProjectExpectationCancellation(
  request: z.infer<typeof projectCancellationRequest>,
  actor: DomainActor,
): Promise<DomainPreview> {
  assertFinanceAdmin(actor);
  const client = await createClient();
  const { data: item, error: itemError } = await client.from("finance_mcp_expected_balances")
    .select("id,version,amount,currency,description,remaining_amount,settled_amount,commitment,project_id")
    .eq("studio_id", actor.studioId).eq("id", request.itemId).maybeSingle();
  if (itemError || !item) throw new Error("The project payment is unavailable.", { cause: itemError });
  if (!item.project_id || item.commitment === "cancelled" || item.version !== request.version) {
    throw new Error("The project payment changed or is not cancellable.");
  }
  const { data: project, error: projectError } = await client.from("projects").select("id,name")
    .eq("studio_id", actor.studioId).eq("id", item.project_id).maybeSingle();
  if (projectError || !project) throw new Error("Project payment cancellation details are unavailable.", { cause: projectError });
  const settled = String(item.settled_amount ?? 0);
  if (moneyUnits(settled) > BigInt(0) && !request.retainSettlement) {
    throw new Error("Explicitly confirm retaining the already settled amount.");
  }
  if (moneyUnits(settled) === BigInt(0) && request.retainSettlement) {
    throw new Error("There is no settled amount to retain.");
  }
  const snapshot = {
    version: item.version,
    amount: String(item.amount),
    settledAmount: settled,
    remainingAmount: String(item.remaining_amount),
    commitment: item.commitment,
    projectId: item.project_id,
  };
  return {
    summary: "Cancel a project payment expectation",
    fields: [
      { label: "Project", value: project.name },
      { label: "Payment", value: item.description || "Project payment" },
      { label: "Expected amount", value: moneyPreview(String(item.amount), item.currency ?? "") },
      { label: "Already settled", value: moneyPreview(settled, item.currency ?? "") },
      { label: "Outstanding amount", value: moneyPreview(String(item.remaining_amount), item.currency ?? "") },
      { label: "Retain settled amount", value: request.retainSettlement ? "Yes, as a separate project payment" : "No settled amount to retain"},
      { label: "Allocation handling", value: "Existing allocations will be released, and the settled portion will be recorded as a separate payment on this project." },
      { label: "Reason", value: request.reason },
    ],
    snapshot,
  };
}

async function executeProjectExpectationCancellation(
  request: z.infer<typeof projectCancellationRequest>,
  actor: DomainActor,
) {
  assertFinanceAdmin(actor);
  const { data, error } = await (await createClient()).rpc("cancel_mcp_finance_project_expectation");
  if (error || !data) return { status: "failed" as const };
  return { status: "completed" as const, result: { id: data, cancelledItemId: request.itemId } as DomainJson };
}

async function prepareSettlement(request: z.infer<typeof settlementRequest>, actor: DomainActor): Promise<DomainPreview> {
  assertFinanceAdmin(actor);
  const client = await createClient();
  const [settings, account, category, expected, balance] = await Promise.all([
    client.from("finance_settings").select("base_currency,cutover_date,finalized_at").eq("studio_id", actor.studioId).maybeSingle(),
    client.from("finance_accounts").select("id,name,currency,archived_at").eq("studio_id", actor.studioId).eq("id", request.accountId).maybeSingle(),
    client.from("finance_categories").select("id,name,direction,nature,default_key,archived_at").eq("studio_id", actor.studioId).eq("id", request.categoryId).maybeSingle(),
    client.from("finance_mcp_expected_balances").select("id,amount,remaining_amount,settled_amount,currency,direction,category_id,description,due_date,expected_payment_date,version,commitment,certainty,is_established,project_id")
      .eq("studio_id", actor.studioId).eq("id", request.expectedItemId).maybeSingle(),
    client.from("finance_account_balances").select("recorded_balance,currency").eq("studio_id", actor.studioId).eq("id", request.accountId).maybeSingle(),
  ]);
  if (settings.error || account.error || category.error || expected.error || balance.error) {
    throw new Error("Finance settlement details are unavailable.", { cause: settings.error ?? account.error ?? category.error ?? expected.error ?? balance.error });
  }
  if (!settings.data?.finalized_at || !account.data || account.data.archived_at || !account.data.currency || !balance.data || balance.data.currency !== account.data.currency || !category.data || category.data.archived_at || !expected.data || !expected.data.currency
    || category.data.default_key && sensitiveCategoryKeys.includes(category.data.default_key as typeof sensitiveCategoryKeys[number])
    || category.data.direction !== expected.data.direction
    || category.data.nature === "owner_distribution" || expected.data.commitment === "cancelled"
    || Number(expected.data.remaining_amount) <= 0) {
    throw new Error("The selected expected payment is unavailable or has changed.");
  }
  const expectedCategory = await client.from("finance_categories").select("id,nature")
    .eq("studio_id", actor.studioId).eq("id", expected.data.category_id ?? "").maybeSingle();
  if (expectedCategory.error) throw new Error("Expected payment category is unavailable.", { cause: expectedCategory.error });
  if (!expectedCategory.data || expectedCategory.data.nature !== category.data.nature) {
    throw new Error("The movement and expected payment categories are incompatible.");
  }
  assertValidDay(request.date, settings.data.cutover_date);
  const currencies = await client.from("finance_currencies").select("code,minor_units")
    .in("code", [account.data.currency, expected.data.currency]);
  if (currencies.error || !currencies.data || currencies.data.length !== new Set([account.data.currency, expected.data.currency]).size) {
    throw new Error("Settlement currency precision is unavailable.", { cause: currencies.error });
  }
  const accountDigits = currencies.data.find((currency) => currency.code === account.data?.currency)?.minor_units;
  const expectedDigits = currencies.data.find((currency) => currency.code === expected.data?.currency)?.minor_units;
  if (accountDigits === undefined || expectedDigits === undefined) throw new Error("Settlement currency precision is unavailable.");
  let settlementFx: { rate: string; source: string; effectiveDate: string } | undefined;
  let appliedAmount: string;
  if (account.data.currency === expected.data.currency) {
    const remaining = financeAmountUnits(String(expected.data.remaining_amount), expectedDigits);
    const payment = financeAmountUnits(request.amount, accountDigits);
    const requested = request.allocationAmount ? financeAmountUnits(request.allocationAmount, expectedDigits) : null;
    if (requested !== null && (requested > payment || requested > remaining)) {
      throw new Error("The requested allocation exceeds the payment or remaining expected amount.");
    }
    appliedAmount = financeAmountText(requested ?? (payment < remaining ? payment : remaining), expectedDigits);
  } else {
    if (request.settlementFxMode === "manual" && !request.settlementManualRate) {
      throw new Error("A settlement exchange rate is required for this currency pair.");
    }
    settlementFx = await resolveFinanceFx(
      account.data.currency,
      expected.data.currency,
      request.date,
      request.settlementFxMode ?? "nbu",
      request.settlementManualRate ?? "",
    );
    const converted = indicativeFinanceConversion(request.amount, settlementFx.rate, accountDigits, expectedDigits);
    if (!converted) throw new Error("The settlement exchange rate cannot represent this payment.");
    const convertedUnits = financeAmountUnits(converted, expectedDigits);
    const remainingUnits = financeAmountUnits(String(expected.data.remaining_amount), expectedDigits);
    appliedAmount = financeAmountText(convertedUnits < remainingUnits ? convertedUnits : remainingUnits, expectedDigits);
  }
  if (request.allocationAmount && financeAmountUnits(request.allocationAmount, 4) !== financeAmountUnits(appliedAmount, 4)) {
    throw new Error("The requested allocation does not match the canonical settlement amount.");
  }
  const project = expected.data.project_id
    ? await client.from("projects").select("id,name").eq("studio_id", actor.studioId).eq("id", expected.data.project_id).maybeSingle()
    : null;
  if (project && (project.error || !project.data)) throw new Error("The settlement project is unavailable.");
  const accountCurrency = account.data.currency;
  const explicitSameCurrencyAmount = !settlementFx ? request.allocationAmount : undefined;
  const remainingAfterPayment = explicitSameCurrencyAmount
    ? (Number(expected.data.remaining_amount) - Number(explicitSameCurrencyAmount)).toFixed(4)
    : financeAmountText(
      financeAmountUnits(String(expected.data.remaining_amount), expectedDigits) - financeAmountUnits(appliedAmount, expectedDigits),
      expectedDigits,
    );
  const fx = await resolveFinanceFx(account.data.currency, settings.data.base_currency, request.date, defaultFinanceReportingSource, "").catch(() => null);
  const snapshot = {
    expectedItemId: expected.data.id,
    expectedProjectId: expected.data.project_id ?? null,
    expectedVersion: expected.data.version,
    expectedAmount: String(expected.data.amount),
    expectedRemaining: String(expected.data.remaining_amount),
    expectedCurrency: expected.data.currency,
    expectedDirection: expected.data.direction,
    expectedCategoryId: expected.data.category_id,
    expectedCategoryNature: expectedCategory.data.nature,
    expectedDescription: expected.data.description ?? "",
    expectedDueDate: expected.data.due_date,
    expectedPaymentDate: expected.data.expected_payment_date,
    accountId: account.data.id,
    accountCurrency: account.data.currency,
    currentAccountBalance: String(balance.data.recorded_balance),
    // Keep previously approved explicit same-currency preview fingerprints.
    ...(explicitSameCurrencyAmount ? {} : { appliedAmount }),
    ...(settlementFx ? { settlementFx } : {}),
    baseCurrency: settings.data.base_currency,
    categoryId: category.data.id,
    categoryName: category.data.name,
    categoryNature: category.data.nature,
    fx,
  };
  return {
    summary: "Record and apply a finance payment",
    fields: [
      { label: "Payment", value: moneyPreview(request.amount, account.data.currency) },
      { label: "Applied to expected payment", value: moneyPreview(explicitSameCurrencyAmount ?? appliedAmount, expected.data.currency) },
      ...(settlementFx ? [{ label: "Settlement exchange rate", value: `${settlementFx.rate} (${settlementFx.source}, ${settlementFx.effectiveDate}) · ${accountCurrency} to ${expected.data.currency}` }] : []),
      { label: "Expected payment", value: expected.data.description ?? "Expected payment" },
      ...(project?.data ? [{ label: "Project", value: `${project.data.name} (${project.data.id})` }] : []),
      { label: "Remaining after payment", value: moneyPreview(remainingAfterPayment, expected.data.currency) },
      { label: "Direction", value: expected.data.direction },
      { label: "Account", value: account.data.name },
      { label: "Category", value: category.data.name },
      { label: "Date", value: request.date },
      { label: "Description", value: request.description || "None" },
      { label: "Reporting currency", value: settings.data.base_currency },
      { label: "Exchange rate", value: fx ? `${fx.rate} (${fx.source}, ${fx.effectiveDate})` : "Unavailable. The posted ledger amount remains in the account currency." },
      { label: "Current account balance", value: moneyPreview(String(balance.data.recorded_balance), account.data.currency) },
      { label: "Account balance after payment", value: moneyPreview(
        moneyText(moneyUnits(String(balance.data.recorded_balance)) + (expected.data.direction === "incoming" ? moneyUnits(request.amount) : -moneyUnits(request.amount))),
        account.data.currency,
      ) },
    ],
    snapshot,
  };
}

async function executeSettlement(request: z.infer<typeof settlementRequest>) {
  const { data, error } = await (await createClient()).rpc("record_mcp_finance_settlement");
  if (error || !data) return { status: error ? "failed" as const : "uncertain" as const };
  return { status: "completed" as const, result: { id: data, expectedItemId: request.expectedItemId } };
}

async function prepareTransfer(request: z.infer<typeof transferRequest>, actor: DomainActor): Promise<DomainPreview> {
  assertFinanceAdmin(actor);
  const client = await createClient();
  const [settings, source, destination, balances] = await Promise.all([
    client.from("finance_settings").select("base_currency,cutover_date,finalized_at").eq("studio_id", actor.studioId).maybeSingle(),
    client.from("finance_accounts").select("id,name,currency,archived_at").eq("studio_id", actor.studioId).eq("id", request.sourceAccountId).maybeSingle(),
    client.from("finance_accounts").select("id,name,currency,archived_at").eq("studio_id", actor.studioId).eq("id", request.destinationAccountId).maybeSingle(),
    client.from("finance_account_balances").select("id,recorded_balance").eq("studio_id", actor.studioId)
      .in("id", [request.sourceAccountId, request.destinationAccountId]),
  ]);
  if (settings.error || source.error || destination.error || balances.error) {
    throw new Error("Finance transfer details are unavailable.", { cause: settings.error ?? source.error ?? destination.error ?? balances.error });
  }
  if (!settings.data?.finalized_at || !source.data || !destination.data || source.data.archived_at || destination.data.archived_at
    || source.data.id === destination.data.id) throw new Error("The selected transfer accounts are unavailable.");
  assertValidDay(request.date, settings.data.cutover_date);
  const sourceBalance = balances.data?.find((balance) => balance.id === source.data?.id);
  const destinationBalance = balances.data?.find((balance) => balance.id === destination.data?.id);
  const currencies = await client.from("finance_currencies").select("code,minor_units")
    .in("code", [source.data.currency, destination.data.currency]);
  if (currencies.error) throw new Error("Finance transfer currencies are unavailable.", { cause: currencies.error });
  const sourceCurrency = currencies.data?.find((currency) => currency.code === source.data?.currency);
  const destinationCurrency = currencies.data?.find((currency) => currency.code === destination.data?.currency);
  if (!sourceBalance || !destinationBalance || !sourceCurrency || !destinationCurrency) {
    throw new Error("Finance transfer balances or currencies are unavailable.");
  }
  const precision = (value: string) => (value.split(".")[1] ?? "").length;
  if (precision(request.amount) > sourceCurrency.minor_units || precision(request.fee) > sourceCurrency.minor_units
    || precision(request.receivedAmount) > destinationCurrency.minor_units
    || source.data.currency === destination.data.currency && moneyUnits(request.amount) !== moneyUnits(request.receivedAmount)) {
    throw new Error("The transfer amounts do not match the selected account currencies.");
  }
  const [fx, destinationFx] = await Promise.all([
    resolveFinanceFx(source.data.currency, settings.data.base_currency, request.date, defaultFinanceReportingSource, ""),
    resolveFinanceFx(destination.data.currency, settings.data.base_currency, request.date, defaultFinanceReportingSource, ""),
  ]).catch(() => { throw new Error("Finance exchange rates are unavailable for this transfer."); });
  const sourceBefore = moneyUnits(String(sourceBalance.recorded_balance));
  const destinationBefore = moneyUnits(String(destinationBalance.recorded_balance));
  const sourceAfter = sourceBefore - moneyUnits(request.amount) - moneyUnits(request.fee);
  const destinationAfter = destinationBefore + moneyUnits(request.receivedAmount);
  const snapshot = {
    sourceAccountId: source.data.id,
    sourceAccountName: source.data.name,
    sourceCurrency: source.data.currency,
    sourceBalance: String(sourceBalance.recorded_balance),
    destinationAccountId: destination.data.id,
    destinationAccountName: destination.data.name,
    destinationCurrency: destination.data.currency,
    destinationBalance: String(destinationBalance.recorded_balance),
    baseCurrency: settings.data.base_currency,
    fx,
    destinationFx,
  };
  return {
    summary: "Transfer funds between StudioFlow accounts",
    fields: [
      { label: "Transfer date", value: request.date },
      { label: "From", value: `${source.data.name} · ${request.amount} ${source.data.currency}` },
      { label: "Transfer fee", value: `${request.fee} ${source.data.currency}` },
      { label: "Total source debit", value: moneyPreview(moneyText(moneyUnits(request.amount) + moneyUnits(request.fee)), source.data.currency) },
      { label: "To", value: `${destination.data.name} · ${request.receivedAmount} ${destination.data.currency}` },
      { label: "Source balance after transfer", value: `${moneyText(sourceAfter)} ${source.data.currency}` },
      { label: "Destination balance after transfer", value: `${moneyText(destinationAfter)} ${destination.data.currency}` },
      { label: "Source reporting rate", value: `${fx.rate} (${fx.source}, ${fx.effectiveDate})` },
      { label: "Destination reporting rate", value: `${destinationFx.rate} (${destinationFx.source}, ${destinationFx.effectiveDate})` },
    ],
    snapshot,
  };
}

async function executeTransfer() {
  const { data, error } = await (await createClient()).rpc("transfer_mcp_finance_funds");
  if (error || !data) return { status: error ? "failed" as const : "uncertain" as const };
  return { status: "completed" as const, result: { id: data, kind: "transfer" } };
}

export const financeActions = [
  defineDomainAction({
    name: "record_finance_movement",
    title: "Record a finance movement",
    scope: MCP_FINANCE_WRITE_SCOPE,
    adminOnly: true,
    endpoint: "POST /rest/v1/rpc/record_mcp_finance_movement",
    requestSchema: movementRequest,
    prepare: prepareMovement,
    execute: executeMovement,
  }),
  defineDomainAction({
    name: "save_finance_expected_item",
    title: "Save an expected finance payment",
    scope: MCP_FINANCE_WRITE_SCOPE,
    adminOnly: true,
    endpoint: "POST /rest/v1/rpc/save_mcp_finance_expected_item",
    requestSchema: expectedItemRequest,
    prepare: prepareExpectedItem,
    execute: executeExpectedItem,
  }),
  defineDomainAction({
    name: "cancel_finance_project_expectation",
    title: "Cancel a project payment expectation",
    scope: MCP_FINANCE_WRITE_SCOPE,
    adminOnly: true,
    endpoint: "POST /rest/v1/rpc/cancel_mcp_finance_project_expectation",
    requestSchema: projectCancellationRequest,
    prepare: prepareProjectExpectationCancellation,
    execute: executeProjectExpectationCancellation,
  }),
  defineDomainAction({
    name: "record_finance_expected_payment",
    title: "Record and settle an expected finance payment",
    scope: MCP_FINANCE_WRITE_SCOPE,
    adminOnly: true,
    endpoint: "POST /rest/v1/rpc/record_mcp_finance_settlement",
    requestSchema: settlementRequest,
    prepare: prepareSettlement,
    execute: executeSettlement,
  }),
  defineDomainAction({
    name: "transfer_finance_funds",
    title: "Transfer funds between accounts",
    scope: MCP_FINANCE_WRITE_SCOPE,
    adminOnly: true,
    endpoint: "POST /rest/v1/rpc/transfer_mcp_finance_funds",
    requestSchema: transferRequest,
    prepare: prepareTransfer,
    execute: executeTransfer,
  }),
];
