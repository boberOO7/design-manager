"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { getActiveStudioAdmin } from "@/data/queries/active-studio-admin";
import { createClient } from "@/lib/supabase/server";
import { resolveFinanceFx } from "@/lib/finance-fx";
import { financeRateSchema } from "@/lib/finance-movements";
import type { FinanceActionState } from "@/lib/finance";
import {
  prepareProjectReceiptAllocation, projectReceiptPreviewSchema, receiptAllocationRowSchema,
  type ProjectReceiptAllocationOptions, type ProjectReceiptAllocationRow,
} from "@/lib/finance-project-receipts";

async function readOptions(client: Awaited<ReturnType<typeof createClient>>, studioId: string, projectId: string) {
  const [settings, categories] = await Promise.all([
    client.from("finance_settings").select("finalized_at").eq("studio_id", studioId).maybeSingle(),
    client.from("finance_categories").select("id").eq("studio_id", studioId).eq("direction", "incoming").eq("nature", "operating"),
  ]);
  if (settings.error || categories.error) throw new Error("Unable to load project receipt eligibility.");
  if (!settings.data?.finalized_at) return null;
  const categoryIds = categories.data.map(category => category.id);

  const options: ProjectReceiptAllocationOptions = { sources: [], targets: [] };
  await Promise.all([
    (async () => {
      for (let offset = 0; ; offset += 1000) {
        const page = await client.from("finance_project_receipt_balances").select("id,description,financial_date,currency,available_amount::text")
          .eq("studio_id", studioId).eq("project_id", projectId).gt("available_amount", 0)
          .order("financial_date").order("id").range(offset, offset + 999);
        if (page.error) throw new Error("Unable to load project receipt balances.", { cause: page.error });
        for (const row of page.data) if (row.id && row.financial_date && row.currency && row.available_amount) {
          options.sources.push({ id: row.id, description: row.description ?? "", date: row.financial_date, currency: row.currency, available: row.available_amount });
        }
        if (page.data.length < 1000) break;
      }
    })(),
    (async () => {
      if (!categoryIds.length) return;
      for (let offset = 0; ; offset += 1000) {
        const page = await client.from("finance_project_expected_balances").select("id,description,order_name,currency,remaining_amount::text,version,due_date,expected_payment_date")
          .eq("studio_id", studioId).eq("project_id", projectId).eq("direction", "incoming")
          .in("category_id", categoryIds).neq("commitment", "cancelled").gt("remaining_amount", 0)
          .order("order_is_default", { ascending: false, nullsFirst: false }).order("order_created_at").order("order_id")
          .order("schedule_position", { nullsFirst: false }).order("due_date", { nullsFirst: false }).order("id").range(offset, offset + 999);
        if (page.error) throw new Error("Unable to load project payment balances.", { cause: page.error });
        for (const row of page.data) if (row.id && row.currency && row.remaining_amount && row.version !== null) {
          options.targets.push({ id: row.id, description: row.description ?? "", orderName: row.order_name, currency: row.currency, remaining: row.remaining_amount, version: row.version, date: row.expected_payment_date ?? row.due_date });
        }
        if (page.data.length < 1000) break;
      }
    })(),
  ]);
  return options;
}

export async function getProjectReceiptAllocationOptions(projectId: string) {
  const admin = await getActiveStudioAdmin();
  if (!admin || !z.uuid().safeParse(projectId).success) return null;
  return readOptions(await createClient(), admin.studio_id, projectId);
}

type PreviewResult =
  | { status: "success"; rows: ProjectReceiptAllocationRow[]; options: ProjectReceiptAllocationOptions; requestId: string }
  | { status: "error"; message: string };

async function receiptQuote(
  client: Awaited<ReturnType<typeof createClient>>, studioId: string,
  source: ProjectReceiptAllocationOptions["sources"][number], currency: string, manualRate?: string,
): Promise<ProjectReceiptAllocationRow["fx"]> {
  if (source.currency === currency) return { rate: "1", source: "identity", effectiveDate: source.date };
  if (!manualRate) {
    // A receipt already settled in this pair has its official rate snapshotted.
    const { data, error } = await client.from("finance_allocations").select("settlement_rate::text")
      .eq("studio_id", studioId).eq("movement_id", source.id).eq("payment_currency", source.currency)
      .eq("obligation_currency", currency).eq("settlement_effective_date", source.date).eq("settlement_source", "nbu")
      .gt("amount", 0).order("created_at").order("id").limit(1);
    if (error) throw new Error("unavailable");
    const rate = financeRateSchema.safeParse(data[0]?.settlement_rate);
    if (rate.success) return { rate: rate.data.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ""), source: "nbu", effectiveDate: source.date };
  }
  return receiptAllocationRowSchema.shape.fx.parse(await resolveFinanceFx(source.currency, currency, source.date, manualRate ? "manual" : "nbu", manualRate ?? ""));
}

export async function previewProjectReceiptAllocation(projectId: string, input: unknown): Promise<PreviewResult> {
  const t = await getTranslations("Finance.projectWorkspace.receiptAllocation");
  const admin = await getActiveStudioAdmin();
  const parsed = projectReceiptPreviewSchema.safeParse(input);
  if (!admin || !z.uuid().safeParse(projectId).success || !parsed.success) return { status: "error", message: t("invalid") };
  const client = await createClient();
  try {
    const [options, currencies] = await Promise.all([
      readOptions(client, admin.studio_id, projectId),
      client.from("finance_currencies").select("code,minor_units"),
    ]);
    if (!options || currencies.error) return { status: "error", message: t("failed") };
    const rows = await prepareProjectReceiptAllocation(options, parsed.data, currencies.data, async (source, currency, manualRate) => {
      try {
        return await receiptQuote(client, admin.studio_id, source, currency, manualRate);
      } catch {
        throw new Error("unavailable");
      }
    });
    return { status: "success", rows, options, requestId: crypto.randomUUID() };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    return { status: "error", message: t(message === "unavailable" || message === "stale" ? message : ["invalid", "amount", "overallocated", "unrepresentable"].includes(message) ? "invalid" : "failed") };
  }
}

export async function confirmProjectReceiptAllocation(projectId: string, requestId: string, input: unknown): Promise<FinanceActionState> {
  const t = await getTranslations("Finance.projectWorkspace.receiptAllocation");
  const admin = await getActiveStudioAdmin();
  const parsed = z.array(receiptAllocationRowSchema).min(1).safeParse(input);
  if (!admin || !z.uuid().safeParse(projectId).success || !z.uuid().safeParse(requestId).success || !parsed.success) return { status: "error", message: t("invalid") };

  const client = await createClient();
  const stale = { status: "error", id: "stalePreview", message: t("stale") } satisfies FinanceActionState;
  const rows = parsed.data.map(({ movementId, itemId, sourceRemaining, itemRemaining, itemVersion, amount, paymentAmount, fx }) =>
    ({ movementId, itemId, sourceRemaining, itemRemaining, itemVersion, amount, paymentAmount, fx }));

  // Replay a committed batch even if its historical quote is temporarily unavailable.
  const prior = await client.from("finance_planning_requests").select("request_id").eq("studio_id", admin.studio_id).eq("request_id", requestId).maybeSingle();
  if (prior.error) return { status: "error", message: t("failed") };
  const official = rows.filter(row => row.fx.source === "nbu");
  if (!prior.data && official.length) {
    const options = await readOptions(client, admin.studio_id, projectId);
    const sources = new Map(options?.sources.map(source => [source.id, source]));
    const targets = new Map(options?.targets.map(target => [target.id, target]));
    const checks = new Map<string, Promise<string | undefined>>();
    for (const row of official) {
      const source = sources.get(row.movementId), target = targets.get(row.itemId);
      if (!source || !target || source.date !== row.fx.effectiveDate) return stale;
      const key = `${source.id}:${target.currency}`;
      if (!checks.has(key)) checks.set(key, receiptQuote(client, admin.studio_id, source, target.currency).then(fx => fx.rate).catch(() => undefined));
    }
    for (const row of official) {
      const source = sources.get(row.movementId), target = targets.get(row.itemId);
      const rate = await checks.get(`${source?.id}:${target?.currency}`);
      if (!rate) return { status: "error", message: t("unavailable") };
      if (rate !== row.fx.rate) return stale;
    }
  }

  const result = await client.rpc("allocate_finance_project_receipts", {
    p_studio_id: admin.studio_id, p_project_id: projectId, p_request_id: requestId, p_rows: rows,
  });
  if (result.error) return result.error.message === "finance_preview_stale" ? stale : { status: "error", message: t("failed") };
  revalidatePath("/finance", "layout");
  revalidatePath("/projects/[projectId]", "page");
  return { status: "success" };
}
