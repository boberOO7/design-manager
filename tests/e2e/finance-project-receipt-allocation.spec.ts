import { expect, test } from "@playwright/test";
import uk from "../../messages/uk.json";
import { automaticLaborSql as sql, createAutomaticLaborFixture } from "../helpers/automatic-labor-fixture";
import { signInLocalTestUser } from "../helpers/auth";

test("allocates the 303 receipt balances to façade installments and an undated extra payment", async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  const fixture = await createAutomaticLaborFixture({ setupPending: true });
  const studio = `'${fixture.studioId}'`, project = `'${fixture.projectId}'`, actor = `'${fixture.admin.id}'`;
  const f = uk.Finance, allocation = f.projectWorkspace.receiptAllocation;
  const additional = "Платіж 5 · паспорт фасаду";
  const obsolete = "Зайвий платіж без дати";
  const movements = () => sql(`select md5(jsonb_agg(to_jsonb(e) order by e.id)::text)
    from public.finance_movement_entries e where e.studio_id=${studio}`);
  const receiptTotals = () => sql(`select jsonb_build_array(sum(received_amount),sum(allocated_amount),sum(available_amount))
    from public.finance_project_receipt_balances where studio_id=${studio} and project_id=${project} and currency='EUR'`);
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  try {
    sql(`begin;
      select set_config('request.jwt.claim.sub',${actor},true);
      do $$declare
        account uuid:=gen_random_uuid();
        category uuid:=(select id from public.finance_categories where studio_id=${studio} and default_key='project_payments');
        main_item uuid;
        facade_order uuid;
        movement uuid;
        receipt record;
      begin
        insert into public.finance_accounts(id,studio_id,name,currency,opening_balance,created_by)
          values(account,${studio},'Test EUR','EUR',0,${actor});
        perform public.save_finance_project_terms(${studio},gen_random_uuid(),${project},jsonb_build_object(
          'stream','design','mode','design','revision',0,'amount','7742','currency','USD','reason','303 fixture'));
        main_item:=public.save_finance_project_item(${studio},gen_random_uuid(),${project},jsonb_build_object('stream','design','item',
          jsonb_build_object('direction','incoming','amount','7742','currency','USD','categoryId',category,'description','Основний договір',
            'commitment','agreed','certainty','fixed','established',false)));
        facade_order:=public.save_finance_project_order(${studio},gen_random_uuid(),${project},jsonb_build_object(
          'intent','create','name','Фасад','plan',jsonb_build_object(
            'revision',0,'pricingMethod','fixed','amount','1000','currency','USD','reason','303 фасад','vatRate',null,'priceBasis',null,
            'known','[]'::jsonb,'items',jsonb_build_array(
              jsonb_build_object('draftKey',gen_random_uuid(),'amount','500','name','Аванс фасаду'),
              jsonb_build_object('draftKey',gen_random_uuid(),'amount','500','name','Фінальний платіж фасаду')))));
        perform public.save_finance_project_order(${studio},gen_random_uuid(),${project},
          jsonb_build_object('intent','confirm','orderId',facade_order,'version',1));
        perform public.save_finance_project_item(${studio},gen_random_uuid(),${project},jsonb_build_object('stream','other','item',
          jsonb_build_object('direction','incoming','amount','1000','currency','USD','categoryId',category,'description','${additional}',
            'commitment','agreed','certainty','fixed','established',false)));
        perform public.save_finance_project_item(${studio},gen_random_uuid(),${project},jsonb_build_object('stream','other','item',
          jsonb_build_object('direction','incoming','amount','125','currency','USD','categoryId',category,'description','${obsolete}',
            'commitment','agreed','certainty','fixed','established',false)));
        for receipt in select * from (values
          ('2025-07-28',1000,660.42,774.20,1.17229982),
          ('2025-11-28',1000,1000,1158.30,1.1583),
          ('2026-01-10',1000,334.24,390.10,1.1671489449),
          ('2026-02-27',3000,3000,3542.70,1.1809),
          ('2026-09-14',1000,1000,1159.16,1.15916),
          ('2026-11-29',1420,653.93,717.54,1.0972766614)
        ) as data(day,cash,used,settled,rate) loop
          movement:=public.record_finance_movement(${studio},gen_random_uuid(),jsonb_build_object(
            'kind','incoming','date',receipt.day,'accountId',account,'amount',receipt.cash,'categoryId',category,
            'description','Тестове надходження '||receipt.day,'fx',jsonb_build_object('rate','46','source','manual','effectiveDate',receipt.day)));
          perform private.allocate_finance_payment_cross(${studio},gen_random_uuid(),main_item,movement,receipt.settled,receipt.used,
            jsonb_build_object('rate',receipt.rate,'source','nbu','effectiveDate',receipt.day));
        end loop;
        movement:=public.record_finance_movement(${studio},gen_random_uuid(),jsonb_build_object(
          'kind','incoming','date','2026-11-29','accountId',account,'amount',250,'categoryId',category,
          'description','Сторноване тестове надходження','fx',jsonb_build_object('rate','46','source','manual','effectiveDate','2026-11-29'),
          'projectReceiptSplits',jsonb_build_array(jsonb_build_object('projectId',${project},'amount','250'))));
        perform public.reverse_finance_movement(${studio},gen_random_uuid(),movement,'2026-11-29','303 fixture reversal');
      end $$;
      commit;`);
    const before = movements();
    expect(JSON.parse(receiptTotals())).toEqual([8420, 6648.59, 1771.41]);
    await page.addInitScript(() => localStorage.setItem("studioflow-theme", "dark"));
    await page.context().addCookies([{ name: "studioflow-locale", value: "uk", url: testInfo.project.use.baseURL! }]);
    await signInLocalTestUser(page, fixture.admin);
    const projectHref = `/projects/${fixture.projectId}?view=finance&workDirection=all&financeTab=payments`;
    await page.goto(projectHref);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    const summary = page.locator("[data-project-receipt-totals]");
    await expect(summary).toContainText(/8\s420,00\sEUR/);
    await expect(summary).toContainText(/1\s771,41\sEUR/);
    const additionalGroup = page.getByRole("region", { name: allocation.additionalPayments });
    const cancellationActions = f.projectWorkspace.actionsFor.replace("{name}", obsolete);
    await additionalGroup.getByRole("button", { name: cancellationActions }).click();
    await page.getByRole("dialog", { name: cancellationActions }).getByRole("button", { name: f.project.cancelExpectation }).click();
    const cancellation = page.getByRole("dialog", { name: f.project.cancelExpectation });
    await cancellation.getByRole("textbox", { name: f.movements.reason }).fill("Дубль очікуваного платежу");
    await cancellation.getByRole("button", { name: f.project.cancelExpectation }).click();
    await expect(cancellation).toHaveCount(0);
    await expect(additionalGroup.getByRole("heading", { name: obsolete })).toHaveCount(0);
    await expect(summary).toContainText(/2\s000,00\sUSD/);
    const cancelledId = sql(`select id from public.finance_project_expected_balances
      where studio_id=${studio} and description='${obsolete}' and commitment='cancelled'`);
    expect(cancelledId).toMatch(/^[0-9a-f-]{36}$/);
    await page.goto(`${projectHref}&stream=other&item=${cancelledId}`);
    await expect(page.getByRole("heading", { name: additional })).toBeVisible();
    await expect(page.getByRole("heading", { name: obsolete })).toHaveCount(0);
    await page.goto(`/finance/expected?status=cancelled&item=${cancelledId}`);
    await expect(page.getByRole("heading", { name: obsolete })).toBeVisible();
    await page.goto(projectHref);

    const additionalRow = additionalGroup.locator("[data-project-payment]").filter({ hasText: additional });
    await expect(additionalRow).toBeVisible();
    const actions = f.projectWorkspace.actionsFor.replace("{name}", additional);
    await additionalRow.getByRole("button", { name: actions }).click();
    await page.getByRole("dialog", { name: actions }).getByRole("button", { name: f.edit, exact: true }).click();
    const editor = page.getByRole("dialog");
    const edited = `${additional} і креслення`;
    await editor.locator('textarea[name="description"]').fill(edited);
    await editor.getByRole("button", { name: f.planning.save, exact: true }).click();
    await expect(editor).toHaveCount(0);
    await expect(additionalGroup.getByRole("heading", { name: edited })).toBeVisible();

    const trigger = summary.getByRole("button", { name: allocation.open });
    const dialog = page.getByRole("dialog", { name: allocation.title });
    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await trigger.click();
    await dialog.getByRole("button", { name: new RegExp(allocation.sources) }).click();
    await expect(dialog.getByText("Тестове надходження 2025-07-28")).toBeVisible();
    await expect(dialog.getByText("Сторноване тестове надходження")).toHaveCount(0);
    await dialog.getByRole("button", { name: new RegExp(allocation.sources) }).click();
    for (const title of ["Аванс фасаду", "Фінальний платіж фасаду", edited]) {
      await dialog.getByRole("checkbox", { name: title }).check();
    }
    await dialog.screenshot({ path: testInfo.outputPath("select-desktop.png"), style: "nextjs-portal { display: none }" });
    await dialog.getByRole("button", { name: allocation.preview, exact: true }).click();
    await expect(dialog.getByRole("heading", { name: allocation.draft })).toBeFocused();
    await expect(dialog.getByRole("checkbox")).toHaveCount(0);
    await expect(dialog.getByRole("textbox")).toHaveCount(0);
    const details = dialog.getByRole("button", { name: allocation.details });
    const detailRows = dialog.getByRole("region", { name: allocation.details }).getByRole("listitem");
    await expect(details).toHaveAttribute("aria-expanded", "false");
    await details.click();
    const firstAllocation = detailRows.first();
    await expect(firstAllocation.getByRole("heading", { name: "Фасад · Аванс фасаду" })).toBeVisible();
    await expect(firstAllocation.getByText(allocation.nbuRate, { exact: true })).toBeVisible();
    await expect(firstAllocation.getByText(/1 EUR = 1,17229982 USD/)).toBeVisible();
    for (const amount of [/^339,58\sEUR$/, /^398,09\sUSD$/, /^0,00\sEUR$/, /^101,91\sUSD$/]) {
      await expect(firstAllocation.getByText(amount)).toBeVisible();
    }
    await dialog.screenshot({ path: testInfo.outputPath("details-desktop.png"), style: "nextjs-portal { display: none }" });
    await details.click();
    await expect(dialog.getByRole("button", { name: allocation.confirm })).toBeEnabled();
    expect(movements()).toBe(before);
    expect(JSON.parse(receiptTotals())).toEqual([8420, 6648.59, 1771.41]);
    await dialog.screenshot({ path: testInfo.outputPath("preview-desktop.png"), style: "nextjs-portal { display: none }" });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await dialog.getByRole("button", { name: allocation.change }).click();
    await expect(dialog.getByRole("heading", { name: allocation.edit })).toBeFocused();
    await dialog.getByRole("textbox", { name: `${allocation.amountToApply} · USD` }).last().fill("600");
    await expect(dialog.getByRole("button", { name: allocation.confirm })).toHaveCount(0);
    await dialog.getByRole("button", { name: allocation.preview, exact: true }).click();
    const confirm = dialog.getByRole("button", { name: allocation.confirm });
    await expect(confirm).toBeEnabled();
    await details.click();
    await expect(detailRows.last().getByText(/1 EUR = 1,0972766614 USD/)).toBeVisible();
    expect(await detailRows.evaluateAll(items => items.every(item => item.scrollWidth <= item.clientWidth))).toBe(true);
    await detailRows.first().scrollIntoViewIfNeeded();
    await dialog.screenshot({ path: testInfo.outputPath("details-mobile.png"), style: "nextjs-portal { display: none }" });
    await details.click();
    await confirm.scrollIntoViewIfNeeded();
    const box = await dialog.boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await dialog.screenshot({ path: testInfo.outputPath("preview-mobile.png"), style: "nextjs-portal { display: none }" });
    await confirm.click();
    await expect(dialog).toHaveCount(0);

    await expect(summary).toContainText(/8\s420,00\sEUR/);
    await expect(summary).toContainText(/224,88\sUSD/);
    expect(movements()).toBe(before);
    expect(JSON.parse(receiptTotals())).toEqual([8420, 8200.74, 219.26]);
    expect(sql(`select sum(remaining_amount)::text from public.finance_project_expected_balances
      where studio_id=${studio} and order_name='Фасад'`)).toMatch(/^0(?:\.0+)?$/);
    expect(pageErrors).toEqual([]);
  } finally {
    sql(`begin; set local session_replication_role=replica;
      delete from public.finance_project_cash_items where studio_id=${studio};
      delete from public.finance_project_cash_revisions where studio_id=${studio};
      delete from public.finance_allocations where studio_id=${studio};
      delete from public.finance_project_items where studio_id=${studio};
      delete from public.finance_project_plan_revisions where studio_id=${studio};
      delete from public.finance_project_terms where studio_id=${studio};
      delete from public.finance_project_orders where studio_id=${studio};
      delete from public.finance_movement_entries where studio_id=${studio};
      delete from public.finance_movements where studio_id=${studio};
      commit;`);
    await fixture.dispose();
  }
});
