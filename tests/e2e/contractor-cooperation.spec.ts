import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { z } from "zod";
import type { Database } from "../../src/types/database.types";
import { signInLocalTestUser } from "../helpers/auth";
import uk from "../../messages/uk.json";

const captureStyle = "nextjs-portal { display: none !important; }";
const t = uk.Contractors;
const p = t.profile;
const local = z.object({ EQUIPMENT_TEST_SUPABASE_URL: z.url(), EQUIPMENT_TEST_SERVICE_KEY: z.string() }).parse(process.env);
if (!["localhost", "127.0.0.1"].includes(new URL(local.EQUIPMENT_TEST_SUPABASE_URL).hostname)) throw new Error("Local contractor fixtures only");
const service = createClient<Database>(local.EQUIPMENT_TEST_SUPABASE_URL, local.EQUIPMENT_TEST_SERVICE_KEY, { auth: { persistSession: false } });
const studioId = randomUUID();
const categoryId = randomUUID();
const projectId = randomUUID();
const polishId = randomUUID();
const showroomId = randomUUID();
const adminOnlyId = randomUUID();
const accounts = (["admin", "employee"] as const).map(role => ({ role, id: "", email: `contractor-${role}-${randomUUID()}@example.test`, password: `Test-${randomUUID()}` }));
const polishName = "Warsaw Works";
const localName = "Майстерня з України";
const projectName = "Контрольний проєкт";
const description = ("Довгий опис матеріалів із можливістю переглянути усі умови. ".repeat(30) + "Останній рядок опису.").trim();

async function choose(page: Page, scope: Locator, label: string, value: string) {
  await scope.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: value, exact: true }).click();
}
function sqlId(value: string) { return `'${z.uuid().parse(value)}'`; }
function localSql(input: string) {
  return execFileSync("docker", ["exec", "-i", "supabase_db_design-manager", "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At"], { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
}

async function signIn(page: Page, account: (typeof accounts)[number]) {
  await page.context().addCookies([{ name: "studioflow-locale", value: "uk", url: new URL(test.info().project.use.baseURL ?? "http://127.0.0.1:3100").origin }]);
  await signInLocalTestUser(page, account);
}

async function assertViewport(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

test.beforeAll(async () => {
  await service.from("studios").insert({ id: studioId, name: "Contractors 2.0 E2E" }).throwOnError();
  for (const account of accounts) {
    const result = await service.auth.admin.createUser({ email: account.email, password: account.password, email_confirm: true });
    if (result.error) throw result.error;
    account.id = result.data.user.id;
    await service.from("profiles").upsert({ id: account.id, email: account.email, full_name: `Contractor ${account.role}`, system_role: account.role, is_active: true }).throwOnError();
    await service.from("studio_members").insert({ studio_id: studioId, user_id: account.id, system_role: account.role, is_active: true }).throwOnError();
  }
  localSql(`
    insert into public.contractor_categories(id,studio_id,name,color_key) values
    (${sqlId(categoryId)},${sqlId(studioId)},'Контрольна категорія','blue');
    insert into public.contractors(id,category_id,name,country_code,phone,description,city,kind,emails,created_by) values
    (${sqlId(polishId)},${sqlId(categoryId)},'Warsaw Works','PL','+48600123456','${description}','Warszawa','supplier',array['sales@example.test','help@example.test'],${sqlId(accounts[0].id)}),
    (gen_random_uuid(),${sqlId(categoryId)},'${localName}','UA','+380635692681',null,'Київ','manufacturer',array['factory@example.test'],${sqlId(accounts[0].id)});
    insert into public.contractors(id,category_id,name,website_url,description,emails,created_by)
    values (${sqlId(showroomId)},${sqlId(categoryId)},'Forma Studio','https://forma.example.test','Меблі для житлових просторів. Каталог моделей доступний на сайті.',array['office@forma.example.test'],${sqlId(accounts[0].id)});
    update public.contractors set country_code='UA' where id=${sqlId(showroomId)};
    update public.contractors set contacts='[{"name":"Ірена Новак","position":"Менеджерка","phone":"+48509876543","email":"irena@example.test"},{"name":"Марта Ковальська","email":"design-studio.warszawa.partners@example.test"}]', website_url='https://warsaw.example.test' where id=${sqlId(polishId)};
    insert into public.projects(id,studio_id,name,total_area_m2,status,start_date,created_by)
    values (${sqlId(projectId)},${sqlId(studioId)},'${projectName}',100,'active',current_date,${sqlId(accounts[0].id)});
    insert into public.project_members(project_id,user_id,project_role,assigned_area_m2,assigned_at)
    values (${sqlId(projectId)},${sqlId(accounts[1].id)},'designer',0,current_date);
    select set_config('request.jwt.claim.sub',${sqlId(accounts[0].id)},false);
    insert into public.contractors(id,category_id,name,country_code,cooperation_status,emails,created_by)
    values (${sqlId(adminOnlyId)},${sqlId(categoryId)},'Контакт лише для адміністратора','DE','prospective',array['future@example.test'],${sqlId(accounts[0].id)});
  `);
});

test.afterAll(async () => {
  localSql(`
    begin;
    delete from public.contractors where category_id in (select id from public.contractor_categories where studio_id=${sqlId(studioId)});
    delete from public.project_members where project_id in (select id from public.projects where studio_id=${sqlId(studioId)});
    delete from public.project_activity where studio_id=${sqlId(studioId)};
    delete from public.notifications where studio_id=${sqlId(studioId)};
    delete from public.projects where studio_id=${sqlId(studioId)};
    set local session_replication_role=replica;
    delete from private.finance_labor_membership_events where studio_id=${sqlId(studioId)};
    set local session_replication_role=origin;
    delete from public.studios where id=${sqlId(studioId)};
    commit;
  `);
  for (const account of accounts) if (account.id) {
    const result = await service.auth.admin.deleteUser(account.id);
    if (result.error) throw result.error;
  }
});

test("catalogue, project links, ratings and private fields respect the member role", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await signIn(page, accounts[0]);
  await page.goto("/contractors");
  const main = page.getByRole("main");
  const polish = main.getByRole("link", { name: polishName, exact: true });
  const localContact = main.getByRole("link", { name: localName, exact: true });
  const recommend = main.getByRole("button", { name: t.recommendation.add.replace("{name}", localName), exact: true });
  await recommend.click();
  await expect(main.getByRole("button", { name: t.recommendation.remove.replace("{name}", localName), exact: true })).toHaveAttribute("aria-pressed", "true");

  await choose(page, main, p.country, "Польща");
  await expect(polish).toBeVisible();
  await expect(localContact).toHaveCount(0);
  const richRow = main.getByRole("row").filter({ has: page.getByRole("link", { name: polishName, exact: true }) });
  await expect(richRow.getByText("Ірена Новак")).toBeVisible();
  await expect(richRow.locator('a[href="tel:+48509876543"]')).toBeVisible();
  await expect(richRow.locator('a[href="mailto:irena@example.test"]')).toBeVisible();
  await page.getByRole("searchbox").fill("Ковальська");
  await expect(richRow.getByText("Марта Ковальська")).toBeVisible();
  await expect(richRow.locator('a[href="mailto:design-studio.warszawa.partners@example.test"]')).toBeVisible();
  await page.getByRole("searchbox").fill("help@example.test");
  await expect(richRow.locator('a[href="mailto:help@example.test"]')).toBeVisible();
  await page.getByRole("searchbox").clear();
  const categoryCell = main.getByRole("row").filter({ has: page.getByRole("link", { name: polishName, exact: true }) }).getByRole("cell", { name: "Контрольна категорія" });
  const categoryBounds = await categoryCell.boundingBox();
  if (!categoryBounds) throw new Error("Missing category cell");
  await page.mouse.click(categoryBounds.x + categoryBounds.width / 2, categoryBounds.y + categoryBounds.height / 2);
  await expect(page).toHaveURL(new RegExp(`/contractors/${polishId}$`));
  await expect(page.getByRole("heading", { name: polishName })).toBeVisible();
  await expect(page.getByText("Останній рядок опису.", { exact: false })).toBeVisible();
  await expect(page.getByRole("link", { name: "+48 600 123 456", exact: true })).toHaveAttribute("href", "tel:+48600123456");
  await expect(main.getByRole("radiogroup")).toHaveCount(6);
  await expect(page.getByRole("link", { name: "sales@example.test" })).toBeVisible();

  await main.getByRole("link", { name: t.title, exact: true }).click();
  await expect(main.getByRole("combobox", { name: p.country, exact: true })).toContainText("Польща");
  await expect(localContact).toHaveCount(0);
  await polish.click();
  await expect(main.getByRole("heading", { name: p.projectTitle, exact: true })).toHaveCount(0);
  await page.goto(`/projects/${projectId}?view=overview`);
  await choose(page, main, p.linkContractor, polishName);
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}`));
  await expect(page.getByRole("link", { name: polishName, exact: true })).toBeVisible();
  await choose(page, main, p.linkContractor, localName);
  await expect(page.getByRole("link", { name: localName, exact: true })).toBeVisible();
  await page.getByRole("button", { name: p.unlinkProject.replace("{name}", localName), exact: true }).click();
  await expect(page.getByRole("link", { name: localName, exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: polishName, exact: true }).click();

  const rating = page.locator("section").filter({ has: page.getByRole("heading", { name: p.rating, exact: true }) }).last();
  await expect(main.getByRole("link", { name: projectName, exact: true })).toBeVisible();
  const quality = rating.getByRole("radiogroup", { name: p.criteria.quality, exact: true });
  const service = rating.getByRole("radiogroup", { name: p.criteria.service, exact: true });
  const stars = quality.getByRole("radio");
  const lit = () => quality.locator("svg[data-filled=\"true\"]");
  await expect(stars).toHaveCount(5);
  const saveRating = rating.getByRole("button", { name: t.save, exact: true });
  await expect(saveRating).toBeDisabled();
  await stars.first().hover();
  await expect(lit()).toHaveCount(1);
  await expect(lit().first()).toHaveAttribute("style", /--ui-danger-border/);
  await stars.nth(1).hover();
  await expect(lit()).toHaveCount(2);
  await expect(lit().first()).toHaveAttribute("style", /--ui-urgent-border/);
  await stars.nth(2).hover();
  await expect(lit()).toHaveCount(3);
  await expect(lit().first()).toHaveAttribute("style", /--ui-warning-border/);
  await stars.nth(1).hover();
  await rating.screenshot({ style: captureStyle, path: testInfo.outputPath("two-star-preview.png") });
  await expect(stars.nth(1)).not.toBeChecked();
  await stars.nth(3).hover();
  await expect(lit()).toHaveCount(4);
  await expect(lit().first()).toHaveAttribute("style", /--ui-rating-gold/);
  await rating.screenshot({ style: captureStyle, path: testInfo.outputPath("four-star-preview.png") });
  await stars.last().hover();
  await expect(lit()).toHaveCount(5);
  await expect(lit().first()).toHaveAttribute("style", /--ui-rating-green/);
  await rating.getByRole("heading", { name: p.rating, exact: true }).hover();
  await expect(lit()).toHaveCount(0);
  await stars.last().check();
  await stars.nth(1).hover();
  await expect(lit()).toHaveCount(2);
  await rating.getByRole("heading", { name: p.rating, exact: true }).hover();
  await expect(lit()).toHaveCount(5);
  await rating.getByRole("button", { name: p.clearCriterion.replace("{criterion}", p.criteria.quality) }).click();
  await expect(stars.first()).toBeFocused();
  await expect(lit()).toHaveCount(0);
  await stars.last().check();
  await service.getByRole("radio").first().focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(service.getByRole("radio").nth(2)).toBeChecked();
  await rating.screenshot({ style: captureStyle, path: testInfo.outputPath("desktop-star-rating.png") });
  await rating.getByRole("button", { name: t.save, exact: true }).click();
  await expect(page.getByText("4,0 / 5", { exact: true })).toBeVisible();
  await expect(rating.getByRole("img", { name: `${p.averageRating} 4,0 / 5 · 1 оцінка` })).toBeVisible();
  await rating.screenshot({ style: captureStyle, path: testInfo.outputPath("desktop-rating-summary.png") });
  await expect(saveRating).toBeDisabled();
  await stars.first().check();
  await expect(saveRating).toBeEnabled();
  await expect(rating.getByRole("status")).toHaveCount(0);
  await stars.last().check();
  await expect(saveRating).toBeDisabled();

  await page.getByText(p.privateTerms, { exact: true }).click();
  const privateSection = page.locator("details").filter({ hasText: p.privateTerms });
  await privateSection.getByRole("textbox", { name: p.discounts }).fill("Синтетична приватна знижка");
  await privateSection.getByRole("button", { name: t.save, exact: true }).click();
  await expect(privateSection.getByRole("status")).toContainText(p.savedMessage);

  await page.getByText(p.manage, { exact: true }).click();
  await page.getByRole("textbox", { name: p.blacklistReason }).fill("Синтетична причина");
  await page.getByRole("button", { name: p.blacklistSet }).click();
  await expect(page.getByText("Синтетична причина", { exact: false }).first()).toBeVisible();

  await signIn(page, accounts[1]);
  await page.goto("/contractors");
  await expect(page.getByRole("link", { name: "Контакт лише для адміністратора" })).toHaveCount(0);
  const ratingSort = main.getByRole("columnheader", { name: p.sortRating, exact: true });
  await ratingSort.getByRole("button").click();
  await expect(ratingSort).toHaveAttribute("aria-sort", "descending");
  const directoryRows = main.locator("[data-contractor-row]:visible");
  const summaryName = `${p.averageRating} 4,0 / 5 · 1 оцінка`;
  await expect(directoryRows.first().getByRole("img", { name: summaryName })).toBeVisible();
  await expect(directoryRows.nth(1).getByText(p.noRatings)).toHaveCount(1);
  await page.screenshot({ style: captureStyle, path: testInfo.outputPath("catalogue-with-rating.png") });
  await main.getByRole("combobox", { name: p.country, exact: true }).click();
  await expect(page.getByRole("option", { name: "Німеччина" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("searchbox").fill(polishName);
  await expect(page.getByText(p.blacklisted, { exact: true }).filter({ visible: true })).toBeVisible();
  await polish.click();
  const resourceSection = main.getByRole("region", { name: p.designerResources });
  const editResources = resourceSection.getByRole("button", { name: p.editDesignerResources });
  const models = resourceSection.getByRole("checkbox", { name: p.designerResourceKinds.models_3d });
  await editResources.click();
  await expect(models).toBeFocused();
  await models.check();
  await models.press("Escape");
  await expect(editResources).toBeFocused();
  await expect(resourceSection.getByRole("listitem").filter({ hasText: p.designerResourceKinds.models_3d })).toContainText(p.resourceUnmarked);
  await editResources.click();
  await models.check();
  await resourceSection.getByRole("button", { name: t.save, exact: true }).click();
  await expect(editResources).toBeFocused();
  await expect(resourceSection.getByRole("listitem").filter({ hasText: p.designerResourceKinds.models_3d })).toContainText(p.onStudioDrive);
  await page.reload();
  await expect(resourceSection.getByRole("listitem").filter({ hasText: p.designerResourceKinds.models_3d })).toContainText(p.onStudioDrive);
  await expect(page.getByText(p.privateTerms, { exact: true })).toHaveCount(0);
  await expect(page.getByText(p.editRating, { exact: true })).toHaveCount(0);
  await expect(page.getByText("4,0 / 5", { exact: true })).toBeVisible();
  await page.getByText(p.writeReview, { exact: true }).click();
  await page.getByRole("textbox", { name: p.reviewBody }).fill("Перевірили якість матеріалів.");
  await choose(page, main, p.reviewProject, projectName);
  await page.getByRole("button", { name: p.submitReview }).click();
  await expect(page.getByText("Перевірили якість матеріалів.", { exact: true })).toBeVisible();
  const review = main.getByRole("listitem").filter({ hasText: "Перевірили якість матеріалів." });
  await expect(review.getByText("Contractor employee", { exact: true })).toBeVisible();
  await expect(review.locator("time")).toHaveAttribute("datetime", /^\d{4}-\d{2}-\d{2}T/u);
  await expect(review.getByRole("link", { name: projectName, exact: true })).toBeVisible();
  await page.screenshot({ style: captureStyle, path: testInfo.outputPath("employee-review.png") });
});

test("deliberate classifications, duplicate confirmation and responsive themes", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await signIn(page, accounts[0]);
  await page.goto("/contractors");
  await page.getByRole("button", { name: t.add, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: t.form.createTitle });
  await expect(dialog.getByRole("textbox", { name: t.form.companyName })).toHaveAttribute("required", "");
  await expect(dialog.getByRole("combobox", { name: t.form.category, exact: true })).toHaveAttribute("aria-required", "true");
  const companyEmail = dialog.getByRole("textbox", { name: p.companyEmail });
  await expect(companyEmail).toBeVisible();
  await expect(companyEmail).toHaveAttribute("required", "");
  await dialog.getByRole("textbox", { name: t.form.companyName }).fill("Warsaw Works Outlet");
  const addCategory = dialog.getByRole("button", { name: p.addCategory, exact: true });
  await addCategory.click();
  const categoryPopover = dialog.getByRole("dialog", { name: p.addCategory });
  const categoryName = categoryPopover.getByRole("textbox", { name: p.addCategory });
  await expect(categoryName).toBeFocused();
  await categoryName.fill("Ненавмисна чернетка");
  await categoryName.press("Escape");
  await expect(categoryPopover).toBeHidden();
  await expect(dialog).toBeVisible();
  await expect(addCategory).toBeFocused();
  await addCategory.click();
  await categoryName.fill("Нова контрольна категорія");
  await categoryName.press("Enter");
  await expect(dialog.getByRole("combobox", { name: t.form.category, exact: true })).toHaveText("Нова контрольна категорія");
  await dialog.getByRole("button", { name: p.addSubcategory, exact: true }).click();
  const subcategoryPopover = dialog.getByRole("dialog", { name: p.addSubcategory });
  await subcategoryPopover.getByRole("textbox", { name: p.addSubcategory }).fill("Вироби");
  await subcategoryPopover.getByRole("button", { name: p.createClassification }).click();
  await expect(dialog.getByRole("combobox", { name: t.form.subcategory, exact: true })).toHaveText("Вироби");
  const city = dialog.getByRole("textbox", { name: p.city });
  await city.fill("Місто з наявного запису");
  await page.route("**/api/cities?**", async (route) => {
    const query = new URL(route.request().url()).searchParams;
    expect(query.get("country")).toBe("PL");
    expect(query.get("q")).toBe("War");
    await route.fulfill({ json: { results: [{
      id: 756135, name: "Warszawa", displayName: "Warszawa, Polska", region: "Mazowieckie", countryName: "Польща",
    }] } });
  });
  await dialog.getByRole("combobox", { name: p.country, exact: true }).click();
  const countryOptions = page.getByRole("listbox").getByRole("option");
  await expect(countryOptions.first()).toHaveText("Україна");
  await expect(countryOptions.nth(3)).toHaveText(p.unspecified);
  await page.screenshot({ style: captureStyle, path: testInfo.outputPath("country-priorities.png") });
  await page.getByRole("option", { name: "Польща", exact: true }).click();
  const citySearch = dialog.getByRole("combobox", { name: p.city });
  await expect(citySearch).toHaveValue("Місто з наявного запису");
  await citySearch.fill("War");
  await expect(page.getByRole("option", { name: /Warszawa/u })).toBeVisible();
  await citySearch.press("Enter");
  await expect(citySearch).toHaveValue("Warszawa");
  // The person shortcut works with all company sections closed.
  await dialog.getByRole("button", { name: p.addContact }).click();
  const person = page.getByRole("dialog", { name: p.person, exact: true });
  await expect(person.getByRole("textbox", { name: p.contactName })).toBeFocused();
  await expect(person.getByRole("textbox", { name: t.form.companyName })).toHaveCount(0);
  await person.getByRole("textbox", { name: p.contactName }).fill("Anna Kowalska");
  const personPhone = person.getByRole("textbox", { name: t.form.phone });
  await personPhone.focus();
  await expect(personPhone).toHaveValue("+");
  await personPhone.pressSequentially("380675519431");
  await personPhone.pressSequentially("9");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() => navigator.clipboard.writeText("+48 600 123 456 7"));
  await personPhone.press("Control+a");
  await personPhone.press("Control+v");
  await expect(person.getByRole("alert")).toHaveText(p.phoneOverflow);
  await person.getByRole("button", { name: p.toCompany }).click();
  await expect(personPhone).toBeFocused();
  await expect(personPhone).toHaveValue("+380 (67) 551-94-31");
  await personPhone.press("End");
  await personPhone.press("Backspace");
  await personPhone.pressSequentially("1");
  await expect(person.getByRole("textbox", { name: t.form.phone })).toHaveValue("+380 (67) 551-94-31");
  await expect(person.getByRole("textbox", { name: p.email, exact: true })).toBeVisible();
  await person.getByRole("textbox", { name: p.position }).fill("Sales");
  await person.getByRole("button", { name: p.toCompany }).click();
  await expect(dialog.getByRole("button", { name: /Anna Kowalska/u })).toBeFocused();
  await dialog.getByText(p.companyContacts, { exact: true }).click();
  await dialog.locator('[name="phone"]').fill("0048 600 123 456");
  await dialog.getByRole("button", { name: t.add, exact: true }).click();
  await expect(companyEmail).toBeFocused();
  await companyEmail.fill("  ");
  await dialog.getByRole("button", { name: t.add, exact: true }).click();
  expect(await companyEmail.evaluate(el => el instanceof HTMLTextAreaElement && el.validationMessage)).toBe(p.emailRequired);
  await companyEmail.fill("invalid-address");
  await dialog.getByRole("button", { name: t.add, exact: true }).click();
  expect(await companyEmail.evaluate(el => el instanceof HTMLTextAreaElement && el.validationMessage)).toBe(p.emailsInvalid);
  await companyEmail.fill("imported@example.test");
  await dialog.getByText(p.about, { exact: true }).click();
  await choose(page, dialog, p.source, "Рекомендація");
  await choose(page, dialog, p.source, p.customValue);
  const customSourceLabel = p.customField.replace("{field}", p.source);
  await dialog.getByRole("textbox", { name: customSourceLabel }).fill("Порада дизайнера");
  await choose(page, dialog, p.segment, "Преміум");
  await dialog.getByText(p.designerResources, { exact: true }).click();
  await dialog.getByRole("checkbox", { name: p.designerResourceKinds.models_3d }).check();
  await dialog.getByRole("checkbox", { name: p.designerResourceKinds.textures }).check();
  await expect(dialog.getByRole("checkbox", { name: p.designerResourceKinds.bim_libraries })).not.toBeChecked();
  await dialog.getByText(p.links, { exact: true }).click();
  await dialog.getByRole("button", { name: p.addLink }).click();
  const instagram = dialog.getByRole("combobox", { name: p.linkKind, exact: true }).last();
  await instagram.click();
  await page.getByRole("option", { name: "Instagram", exact: true }).click();
  await dialog.getByRole("textbox", { name: p.linkUrl }).last().fill("https://www.instagram.com/fixture");
  await expect(dialog.getByRole("textbox", { name: p.linkLabel })).toHaveCount(0);
  await dialog.getByRole("button", { name: t.add, exact: true }).click();
  await expect(dialog.getByText(p.duplicates, { exact: true })).toBeVisible();
  await expect(dialog.locator('[name="phone"]')).toHaveValue("+48 600 123 456");
  await page.screenshot({ style: captureStyle, path: testInfo.outputPath("duplicate-warning.png") });
  await dialog.getByRole("button", { name: p.saveDuplicate }).click();
  await expect(page.getByRole("heading", { name: "Warsaw Works Outlet" })).toBeVisible();
  await expect(page.getByRole("link", { name: "+48 600 123 456", exact: true })).toHaveAttribute("href", "tel:+48600123456");
  await expect(page.getByText("Anna Kowalska", { exact: true })).toBeVisible();
  await expect(page.getByText("Вироби", { exact: false })).toBeVisible();
  await expect(page.getByText("Warszawa, Польща", { exact: true })).toBeVisible();
  const resourceRow = (name: string) => page.getByRole("listitem").filter({ hasText: name });
  await expect(resourceRow(p.designerResourceKinds.models_3d)).toContainText(p.onStudioDrive);
  await expect(resourceRow(p.designerResourceKinds.textures)).toContainText(p.onStudioDrive);
  await expect(resourceRow(p.designerResourceKinds.bim_libraries)).toContainText(p.resourceUnmarked);
  const outletId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  localSql(`update public.contractors set external_links = external_links || '[{"label":"Legacy catalogue","url":"https://example.test/catalog","kind":"resource"}]'::jsonb where id=${sqlId(outletId)};`);
  await page.reload();
  await expect(page.getByRole("link", { name: "Legacy catalogue" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: t.openSocialLink.replace("{network}", "Instagram").replace("{name}", "Warsaw Works Outlet"), exact: true })).toHaveAttribute("href", "https://www.instagram.com/fixture");
  await expect(page.getByText("Порада дизайнера", { exact: true })).toBeVisible();
  await expect(page.getByText("Преміум", { exact: true })).toBeVisible();
  await page.getByRole("main").getByRole("button", { name: t.edit, exact: true }).click();
  const edit = page.getByRole("dialog", { name: t.form.editTitle });
  await edit.getByText(p.about, { exact: true }).click();
  await expect(edit.getByRole("textbox", { name: customSourceLabel })).toHaveValue("Порада дизайнера");
  await expect(edit.getByRole("combobox", { name: p.segment })).toHaveText("Преміум");
  await edit.getByText(p.designerResources, { exact: true }).click();
  await expect(edit.getByRole("checkbox", { name: p.designerResourceKinds.models_3d })).toBeChecked();
  await edit.getByRole("checkbox", { name: p.designerResourceKinds.models_3d }).uncheck();
  await edit.getByRole("checkbox", { name: p.designerResourceKinds.textures }).uncheck();
  await edit.getByText(p.links, { exact: true }).click();
  await expect(edit.getByRole("combobox", { name: p.linkKind, exact: true })).toHaveText("Instagram");
  await edit.getByRole("textbox", { name: p.linkUrl }).fill("https://www.instagram.com/fixture-update");
  await edit.getByRole("button", { name: p.addContact }).click();
  await person.getByRole("textbox", { name: p.contactName }).fill("Jan Nowak");
  await personPhone.focus();
  await personPhone.pressSequentially("442071234567");
  await expect(personPhone).toHaveValue("+442071234567");
  await person.getByRole("button", { name: p.saveContractor, exact: true }).click();
  const duplicate = person.getByRole("button", { name: p.saveDuplicate });
  await expect(duplicate).toBeVisible();
  await duplicate.click();
  await expect(person).toBeHidden();
  await expect(resourceRow(p.designerResourceKinds.models_3d)).toContainText(p.resourceUnmarked);
  await expect(resourceRow(p.designerResourceKinds.textures)).toContainText(p.resourceUnmarked);
  await expect(page.getByRole("link", { name: t.openSocialLink.replace("{network}", "Instagram").replace("{name}", "Warsaw Works Outlet"), exact: true })).toHaveAttribute("href", "https://www.instagram.com/fixture-update");
  expect(localSql(`select external_links @> '[{"label":"Legacy catalogue","kind":"resource"}]'::jsonb from public.contractors where id=${sqlId(outletId)};`)).toBe("t");
  await expect(page.getByText("Jan Nowak", { exact: true })).toBeVisible();
  await expect(page.getByText("Anna Kowalska", { exact: true })).toBeVisible();
  await expect(page.locator('a[href="tel:+442071234567"]')).toBeVisible();
  await expect(page.locator('a[href="tel:+380675519431"]')).toBeVisible();
  expect(localSql(`select count(*) from public.contractor_categories where studio_id=${sqlId(studioId)} and name='Ненавмисна чернетка';`)).toBe("0");

  for (const [device, viewport] of [["desktop", { width: 1440, height: 960 }], ["mobile", { width: 390, height: 844 }]] as const) {
    for (const theme of ["light", "dark"]) {
      const reducedMotion = device === "mobile" && theme === "dark";
      await page.setViewportSize(viewport);
      await page.emulateMedia({ reducedMotion: reducedMotion ? "reduce" : "no-preference" });
      await page.evaluate(value => localStorage.setItem("studioflow-theme", value), theme);
      await page.goto("/contractors");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const main = page.getByRole("main");
      const country = main.getByRole("combobox", { name: p.country, exact: true });
      await country.focus();
      await country.press("Enter");
      await expect(page.getByRole("option", { name: "Польща", exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(country).toBeFocused();
      await choose(page, main, p.country, "Польща");
      await assertViewport(page);
      await page.screenshot({ style: captureStyle, path: testInfo.outputPath(`${device}-${theme}-catalogue.png`) });
      const filters = page.getByRole("button", { name: t.mobile.filters, exact: true });
      await filters.click();
      await expect(page.getByRole("dialog", { name: t.mobile.filters })).toBeVisible();
      const filterDialog = page.getByRole("dialog", { name: t.mobile.filters });
      if (device === "desktop") {
        await expect(filterDialog).not.toHaveAttribute("aria-modal", "true");
        const triggerBox = await filters.boundingBox();
        const panelBox = await filterDialog.boundingBox();
        if (!triggerBox || !panelBox) throw new Error("Missing filter panel bounds");
        expect(Math.abs(panelBox.x - triggerBox.x)).toBeLessThan(2);
        expect(panelBox.y).toBeGreaterThanOrEqual(triggerBox.y + triggerBox.height);
      } else {
        await expect(filterDialog).toHaveAttribute("aria-modal", "true");
      }
      const ratingFilter = filterDialog.getByRole("combobox", { name: p.rating, exact: true });
      const minimumRating = t.filterSections.ratingMinimum.replace("{score}", "4");
      await ratingFilter.press("Enter");
      const ratingOption = page.getByRole("option", { name: minimumRating, exact: true });
      await expect(ratingOption).toBeInViewport({ ratio: 1 });
      await page.screenshot({ style: captureStyle, path: testInfo.outputPath(`${device}-${theme}-rating-filter.png`), animations: "disabled" });
      await page.keyboard.press("Escape");
      await expect(ratingFilter).toBeFocused();
      await choose(page, filterDialog, p.rating, minimumRating);
      await expect(ratingFilter).toHaveText(minimumRating);
      await choose(page, filterDialog, p.rating, t.filterSections.allRatings);

      const cooperationFilter = filterDialog.getByRole("combobox", { name: t.cooperation.label, exact: true });
      await cooperationFilter.click();
      const verifiedOption = page.getByRole("option", { name: t.cooperation.verified, exact: true });
      await expect(verifiedOption).toBeInViewport({ ratio: 1 });
      await page.screenshot({ style: captureStyle, path: testInfo.outputPath(`${device}-${theme}-cooperation-filter.png`), animations: "disabled" });
      await page.keyboard.press("Escape");
      await expect(cooperationFilter).toBeFocused();
      await choose(page, filterDialog, p.kind, p.kindLabels.supplier);
      const typeFilter = filterDialog.getByRole("combobox", { name: p.kind });
      expect(await typeFilter.locator("[data-select-label]").evaluate(label => label.scrollWidth <= label.clientWidth)).toBe(true);
      await filterDialog.getByRole("heading").hover();
      await page.screenshot({ style: captureStyle, path: testInfo.outputPath(`${device}-${theme}-filters.png`) });
      if (device === "desktop") {
        const count = await main.locator("[data-contractor-row]:visible").count();
        await expect(filterDialog.getByRole("status")).toHaveText(t.filterResults.replace("{count}", String(count)));
        await typeFilter.click();
        await page.keyboard.press("Escape");
        await expect(filterDialog).toBeVisible();
        await expect(typeFilter).toBeFocused();
        await filters.click();
      } else {
        await filterDialog.getByRole("button", { name: /Показати/ }).click();
      }
      await expect(filterDialog).toBeHidden();
      await expect(filters).toBeFocused();
      const chips = main.getByRole("group", { name: t.activeFilters });
      await expect(chips.getByRole("button")).toHaveCount(2);
      await chips.getByRole("button", { name: new RegExp(p.kindLabels.supplier) }).click();
      await expect(chips.getByRole("button")).toHaveCount(1);
      await expect(country).toContainText("Польща");
      await filters.click();
      await expect(typeFilter).toContainText(p.allKinds);
      await filterDialog.getByRole("button", { name: p.clearFilters }).click();
      await expect(chips).toHaveCount(0);
      if (device === "desktop") {
        await main.getByRole("heading", { name: t.title, exact: true }).click();
        await expect(filterDialog).toBeHidden();
        await filters.click();
      }
      await page.keyboard.press("Escape");
      await expect(filters).toBeFocused();
      const profileLink = main.getByRole("link", { name: polishName, exact: true });
      if (device === "mobile") {
        const card = main.getByRole("listitem").filter({ has: page.getByRole("link", { name: polishName, exact: true }) });
        await card.scrollIntoViewIfNeeded();
        const cardBounds = await card.boundingBox();
        if (!cardBounds) throw new Error("Missing contractor card");
        await page.mouse.click(cardBounds.x + cardBounds.width - 5, cardBounds.y + cardBounds.height / 2);
      } else {
        await profileLink.press("Enter");
      }
      await expect(page).toHaveURL(new RegExp(`/contractors/${polishId}$`));
      await expect(page.getByRole("heading", { name: polishName, exact: true, level: 1 })).toBeVisible();
      await assertViewport(page);
      await page.screenshot({ style: captureStyle, path: testInfo.outputPath(`${device}-${theme}-profile.png`), fullPage: true });
      if (device === "mobile") {
        await main.getByRole("button", { name: p.showDescription }).click();
        await expect(main.getByRole("button", { name: p.hideDescription })).toHaveAttribute("aria-expanded", "true");
        await main.getByRole("button", { name: p.hideDescription }).click();
      }
      await main.getByRole("button", { name: t.edit, exact: true }).click();
      await expect(page.getByRole("dialog", { name: t.form.editTitle })).toBeVisible();
      await expect(page.getByRole("dialog").getByRole("textbox", { name: t.form.companyName })).toBeFocused();
      const profileCountry = page.getByRole("dialog").getByRole("combobox", { name: p.country, exact: true });
      await profileCountry.click();
      await expect(page.getByRole("listbox").getByRole("option").first()).toHaveText("Польща");
      await page.keyboard.press("Escape");
      await assertViewport(page);
      await page.screenshot({ style: captureStyle, path: testInfo.outputPath(`${device}-${theme}-edit.png`) });
      const companyEditor = page.getByRole("dialog", { name: t.form.editTitle });
      const newPerson = page.getByRole("dialog", { name: p.person, exact: true });
      await companyEditor.getByRole("button", { name: device === "mobile" ? p.addPersonShort : p.addContact }).click();
      await expect(newPerson.getByRole("textbox", { name: p.contactName })).toBeFocused();
      await newPerson.getByRole("textbox", { name: t.form.phone }).fill("+48 501222333");
      await expect(newPerson.getByRole("textbox", { name: t.form.phone })).toHaveValue("+48 501 222 333");
      await newPerson.getByRole("button", { name: p.saveContractor }).click();
      await expect(newPerson.getByText(p.personNameRequired)).toBeVisible();
      await newPerson.getByRole("textbox", { name: /Ім’я/u }).fill("Anna Kowalska");
      await expect(newPerson.getByRole("textbox", { name: p.position })).toBeVisible();
      await assertViewport(page);
      await page.screenshot({ style: captureStyle, path: testInfo.outputPath(`${device}-${theme}-person.png`) });
      await newPerson.getByRole("button", { name: p.removeContact }).click();
      await expect(companyEditor.getByRole("button", { name: device === "mobile" ? p.addPersonShort : p.addContact })).toBeFocused();
      const contactsSection = page.getByRole("dialog").locator("details").filter({ has: page.getByText(p.companyContacts, { exact: true }) });
      const contactsTrigger = contactsSection.locator("summary");
      const duration = await contactsSection.evaluate(el => getComputedStyle(el, "::details-content").transitionDuration);
      expect(duration.split(",").some(value => parseFloat(value) > 0)).toBe(!reducedMotion);
      if (device === "desktop" && theme === "dark") {
        // Sample both directions on the live browser timeline while the field panel moves.
        const samples = await contactsSection.evaluate(async element => {
          const summary = element.querySelector("summary");
          if (!summary) throw new Error("Missing disclosure trigger");
          const sizes = async () => {
            const frames = [];
            const start = performance.now();
            do {
              await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
              frames.push(parseFloat(getComputedStyle(element, "::details-content").blockSize));
            } while (performance.now() - start < 240);
            return frames;
          };
          summary.click();
          const opening = await sizes();
          summary.click();
          const closing = await sizes();
          return { opening, closing };
        });
        const expanded = Math.max(...samples.opening);
        for (const frames of [samples.opening, samples.closing]) {
          expect(frames.some(height => height > 0 && height < expanded)).toBe(true);
        }
        expect(samples.closing.at(-1)).toBe(0);
      }
      await contactsTrigger.press("Tab");
      await expect(contactsSection.locator("..").locator("summary").nth(1)).toBeFocused();
      await contactsTrigger.press("Enter");
      await expect(contactsSection.getByLabel(t.form.phone, { exact: true })).toBeVisible();
      await expect(companyEditor.getByRole("textbox", { name: p.companyEmail })).toHaveCSS("resize", "none");
      await contactsSection.screenshot({ style: captureStyle, path: testInfo.outputPath(`${device}-${theme}-contacts-open.png`) });
      await contactsTrigger.press("Enter");
      await contactsTrigger.press("Enter");
      await expect(contactsSection.getByLabel(t.form.phone, { exact: true })).toBeVisible();
      await contactsTrigger.press("Enter");
      await expect(contactsSection.getByLabel(t.form.phone, { exact: true })).toBeHidden();
      await companyEditor.getByText(p.designerResources, { exact: true }).click();
      await expect(companyEditor.getByRole("checkbox", { name: p.designerResourceKinds.bim_libraries })).toBeVisible();
      await assertViewport(page);
      await page.screenshot({ style: captureStyle, path: testInfo.outputPath(`${device}-${theme}-resources.png`) });
      await companyEditor.getByText(p.designerResources, { exact: true }).click();
      const categoryTrigger = page.getByRole("button", { name: p.addCategory, exact: true });
      await categoryTrigger.click();
      const categoryInput = page.getByRole("textbox", { name: p.addCategory });
      await expect(categoryInput).toBeFocused();
      const popover = page.getByRole("dialog", { name: p.addCategory });
      if (reducedMotion) await expect(popover).toHaveCSS("animation-name", "none");
      else await expect(popover).not.toHaveCSS("animation-name", "none");
      await expect(popover).toHaveCSS("opacity", "1");
      await page.screenshot({ style: captureStyle, path: testInfo.outputPath(`${device}-${theme}-classification.png`) });
      await categoryInput.press("Escape");
      await expect(categoryTrigger).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(main.getByRole("button", { name: t.edit, exact: true })).toBeFocused();
    }
  }
});

test("directory contact previews fit compact, tablet and desktop layouts", async ({ page }, testInfo) => {
  await signIn(page, accounts[0]);
  localSql(`
    with samples(category, color_key, name, website_url) as (values
      ('Меблі', 'orange', '4corners', 'https://4corners.example.test'),
      ('Освітлення', 'green', 'Lumen', 'https://lumen.example.test'),
      ('Декор', 'purple', 'Atelier Terra', 'https://terra.example.test'),
      ('Текстиль', 'blue', 'Льон і простір', 'https://linen.example.test'),
      ('Двері та скляні перегородки для інтер’єрів', 'teal', 'Майстерня архітектурного скла та індивідуальних інтер’єрних рішень', 'https://architecture-glass-partners.example.test')
    ), categories as (
      insert into public.contractor_categories(studio_id, name, color_key)
      select ${sqlId(studioId)}, category, color_key from samples returning id, name
    )
    insert into public.contractors(category_id, name, website_url, emails, created_by)
    select categories.id, samples.name, samples.website_url, array['studio@example.test'], ${sqlId(accounts[0].id)}
    from samples join categories on categories.name = samples.category;
    update public.contractors set external_links='[{"label":"Instagram","url":"https://www.instagram.com/warsaw","kind":"social"}]'
    where id=${sqlId(polishId)};
    update public.contractors set website_url=null, external_links='[{"label":"Instagram","url":"https://www.instagram.com/atelier","kind":"social"}]'
    where name='Atelier Terra' and category_id in (select id from public.contractor_categories where studio_id=${sqlId(studioId)});
    update public.contractors set website_url='https://www.instagram.com/lumen',
      external_links='[{"label":"Instagram","url":"https://instagram.com/lumen/","kind":"social"}]'
    where name='Lumen' and category_id in (select id from public.contractor_categories where studio_id=${sqlId(studioId)});
    with subcategory as (
      insert into public.contractor_subcategories(category_id, name)
      select id, 'М’які меблі' from public.contractor_categories where studio_id=${sqlId(studioId)} and name='Меблі'
      returning id, category_id
    )
    update public.contractors c set subcategory_id=s.id from subcategory s where c.category_id=s.category_id;
  `);
  await page.goto("/contractors");
  for (const width of [320, 900, 1280, 1600, 1920]) {
    await page.setViewportSize({ width, height: width === 1920 ? 1080 : 900 });
    await page.evaluate(theme => localStorage.setItem("studioflow-theme", theme), width >= 1600 || width === 320 ? "dark" : "light");
    await page.goto("/contractors");
    await assertViewport(page);
    const main = page.getByRole("main");
    const name = page.getByRole("link", { name: polishName, exact: true });
    const preview = main.getByRole("row").or(main.getByRole("listitem")).filter({ has: name }).filter({ visible: true });
    await expect(preview.getByText("Ірена Новак", { exact: true })).toBeVisible();
    if (width === 320) {
      expect(await name.evaluate(link => link.scrollWidth <= link.clientWidth)).toBe(true);
      const country = main.getByRole("combobox", { name: p.country, exact: true });
      expect(await country.locator("[data-select-label]").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await country.click();
      await expect(page.getByRole("option", { name: "Польща", exact: true })).toBeVisible();
      await assertViewport(page);
      await page.keyboard.press("Escape");
    }
    await expect(preview.locator('a[href="mailto:irena@example.test"]')).toBeVisible();
    const rows = main.locator("[data-contractor-row]:visible");
    const heights = await rows.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().height));
    expect(heights.length).toBeGreaterThanOrEqual(8);
    const desktop = await main.getByRole("table").isVisible();
    expect([...new Set(heights)]).toEqual([desktop ? 44 : 56]);
    // Direct contact actions remain clickable above the full-row profile link.
    const website = preview.getByRole("link", { name: t.openLink.replace("{name}", polishName) });
    if (desktop) {
      await expect(preview.getByRole("cell").filter({ has: name }).getByRole("link")).toHaveCount(1);
      const category = main.getByRole("cell").filter({ hasText: "М’які меблі" });
      const badge = category.getByText("Меблі", { exact: true });
      const centered = await badge.evaluate(el => {
        const row = el.closest("tr")!.getBoundingClientRect();
        const badge = el.getBoundingClientRect();
        return Math.abs((row.top + row.bottom - badge.top - badge.bottom) / 2) <= 1;
      });
      expect(centered).toBe(true);
      if (width === 1920) {
        expect(await main.getByRole("table").evaluate(el => el.clientWidth)).toBeGreaterThan(1536);
        await expect(website.getByText("warsaw.example.test")).toBeVisible();
      }
    }
    await website.scrollIntoViewIfNeeded();
    const target = await website.evaluate(link => {
      const { left, top, right, bottom, width, height } = link.getBoundingClientRect();
      const paddingIsClickable = [[left + 2, top + 2], [right - 2, bottom - 2]].every(([x, y]) =>
        document.elementFromPoint(x, y)?.closest("a") === link);
      return { width, height, paddingIsClickable };
    });
    expect(target.height).toBeGreaterThanOrEqual(desktop ? 24 : 32);
    expect(target.width).toBeGreaterThanOrEqual(desktop ? 24 : 40);
    expect(target.paddingIsClickable).toBe(true);
    await expect(website).toHaveAttribute("href", "https://warsaw.example.test");
    const socialLink = (name: string) => main.getByRole("link", {
      name: t.openSocialLink.replace("{network}", "Instagram").replace("{name}", name), exact: true,
    }).filter({ visible: true });
    await expect(socialLink(polishName)).toHaveAttribute("href", "https://www.instagram.com/warsaw");
    await expect(socialLink("Atelier Terra")).toHaveAttribute("href", "https://www.instagram.com/atelier");
    await expect(socialLink("Lumen")).toHaveCount(1);
    await expect(socialLink("Lumen").locator("svg rect")).toHaveCount(1);
    if (desktop) {
      const emptyLink = rows.filter({ has: page.getByRole("link", { name: localName, exact: true }) })
        .getByRole("cell").nth(6).getByText("—", { exact: true });
      const centerX = (locator: Locator) => locator.evaluate(element => {
        const box = element.getBoundingClientRect();
        return box.left + box.width / 2;
      });
      const firstIcon = await centerX(website.locator("svg"));
      expect(Math.abs(firstIcon - await centerX(socialLink("Atelier Terra").locator("svg")))).toBeLessThanOrEqual(1);
      expect(Math.abs(firstIcon - await centerX(emptyLink))).toBeLessThanOrEqual(1);
    }
    expect(await socialLink(polishName).evaluate(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return document.elementFromPoint(x + width / 2, y + height / 2)?.closest("a") === el;
    })).toBe(true);
    const emailLink = preview.locator('a[href="mailto:irena@example.test"]');
    await emailLink.scrollIntoViewIfNeeded();
    expect(await emailLink.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)?.closest("a") === el;
    })).toBe(true);
    if (desktop) {
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      await preview.getByRole("button", { name: t.copyPhone.replace("{phone}", "+48 509 876 543") }).click();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("+48509876543");
    }
    await page.screenshot({ style: captureStyle, path: testInfo.outputPath(`catalogue-${width}.png`) });
    await main.getByRole("searchbox").fill("Ковальська");
    await expect(preview.getByText("Марта Ковальська")).toBeVisible();
    await expect(preview.locator('a[href="mailto:design-studio.warszawa.partners@example.test"]')).toBeVisible();
    await assertViewport(page);
    if (width === 320) await page.screenshot({ style: captureStyle, path: testInfo.outputPath("mobile-contact-search.png") });
  }
});

test("large contractor directory paginates without narrowing search or export", async ({ page }, testInfo) => {
  await signIn(page, accounts[0]);
  localSql(`
    insert into public.contractors (category_id, name, description, emails, created_by)
    select ${sqlId(categoryId)}, 'Тестовий постачальник ' || lpad(i::text, 3, '0'),
      case when i = 290 then 'Унікальний матеріал наприкінці каталогу' else repeat('Опис матеріалів і умов співпраці. ', 8) end,
      array['vendor-' || i || '@example.test'], ${sqlId(accounts[0].id)}
    from generate_series(1, 290) i;
  `);
  try {
    const total = localSql(`select count(*) from public.contractors where category_id in (select id from public.contractor_categories where studio_id=${sqlId(studioId)});`);
    await page.goto("/contractors");
    const main = page.getByRole("main");
    const rows = main.locator("[data-contractor-row]:visible");
    const allRows = main.locator("[data-contractor-row]");
    const pagination = main.getByRole("navigation", { name: t.pagination.label });
    const previous = pagination.getByRole("button", { name: t.pagination.previous });
    const next = pagination.getByRole("button", { name: t.pagination.next });
    const range = (start: number, end: number) => t.pagination.range.replace("{start}", String(start)).replace("{end}", String(end)).replace("{total}", total);
    await expect(allRows).toHaveCount(50);
    await expect(rows).toHaveCount(25);
    await expect(pagination.getByRole("status")).toHaveText(range(1, 25));
    await expect(previous).toBeDisabled();
    await next.press("Enter");
    await expect(pagination.getByRole("status")).toHaveText(range(26, 50));
    await expect(rows).toHaveCount(25);
    const firstOnPage = rows.first().getByRole("link", { name: /Тестовий постачальник/u });
    await expect(firstOnPage).toBeFocused();
    await firstOnPage.press("Enter");
    await expect(page.getByRole("heading", { name: /Тестовий постачальник/u })).toBeVisible();
    await main.getByRole("link", { name: t.title, exact: true }).click();
    await expect(pagination.getByRole("status")).toHaveText(range(26, 50));
    await choose(page, pagination, t.pagination.pageSize, "50");
    await expect(rows).toHaveCount(50);
    await expect(pagination.getByRole("status")).toHaveText(range(1, 50));
    await pagination.screenshot({ style: captureStyle, path: testInfo.outputPath("pagination-desktop.png") });
    const sizeSelect = pagination.getByRole("combobox", { name: t.pagination.pageSize });
    const sizeLabel = sizeSelect.locator("[data-select-label]");
    await sizeSelect.press("Enter");
    const largestSize = page.getByRole("option", { name: "100", exact: true }).locator("span:last-child").last();
    await expect(largestSize).toBeInViewport();
    const optionText = await largestSize.evaluate(element => {
      const style = getComputedStyle(element);
      return { fits: element.scrollWidth <= element.clientWidth, size: style.fontSize, weight: style.fontWeight, numeric: style.fontVariantNumeric, x: element.getBoundingClientRect().left };
    });
    const triggerText = await sizeLabel.evaluate(element => {
      const style = getComputedStyle(element);
      return { fits: element.scrollWidth <= element.clientWidth, size: style.fontSize, weight: style.fontWeight, numeric: style.fontVariantNumeric, x: element.getBoundingClientRect().left };
    });
    expect(optionText).toEqual({ ...triggerText, fits: true });
    await page.screenshot({ style: captureStyle, path: testInfo.outputPath("pagination-desktop-open.png"), animations: "disabled" });
    await page.keyboard.press("Escape");
    await expect(sizeSelect).toBeFocused();
    const search = main.getByRole("searchbox", { name: t.searchLabel });
    await search.fill("Унікальний матеріал наприкінці каталогу");
    await expect(rows).toHaveCount(1);
    await expect(rows.getByRole("link", { name: "Тестовий постачальник 290" })).toBeVisible();
    await search.clear();
    await expect(rows).toHaveCount(50);

    await main.getByRole("button", { name: t.actions, exact: true }).click();
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: t.csv.export, exact: true }).click();
    const download = await downloadPromise;
    const csvPath = testInfo.outputPath("large-catalogue.csv");
    await download.saveAs(csvPath);
    expect(await readFile(csvPath, "utf8")).toContain("Тестовий постачальник 290");

    await page.setViewportSize({ width: 320, height: 720 });
    await choose(page, pagination, t.pagination.pageSize, "100");
    await next.click();
    await next.click();
    await expect(rows).toHaveCount(Number(total) - 200);
    await expect(pagination.getByRole("status")).toHaveText(range(201, Number(total)));
    await expect(next).toBeDisabled();
    await previous.click();
    await expect(pagination.getByRole("status")).toHaveText(range(101, 200));
    await page.evaluate(() => localStorage.setItem("studioflow-theme", "dark"));
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await pagination.screenshot({ style: captureStyle, path: testInfo.outputPath("pagination-mobile.png") });
    await sizeSelect.click();
    await expect(largestSize).toBeInViewport();
    expect(await largestSize.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.screenshot({ style: captureStyle, path: testInfo.outputPath("pagination-mobile-open.png"), animations: "disabled" });
    await page.getByRole("option", { name: "100", exact: true }).click();
    await expect(sizeLabel).toHaveText("100");
    expect(await sizeLabel.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await assertViewport(page);
  } finally {
    localSql(`delete from public.contractors where category_id=${sqlId(categoryId)} and name like 'Тестовий постачальник %';`);
  }
});

test("filters and sorts the directory and previews, imports and exports contractor CSV", async ({ page }, testInfo) => {
  await signIn(page, accounts[0]);
  localSql(`
    update public.contractors set contact_source='Referral', designer_resources='{textures}'
    where id=${sqlId(polishId)};
    insert into public.contractor_projects(contractor_id,project_id) values (${sqlId(polishId)},${sqlId(projectId)}) on conflict do nothing;
  `);
  await page.goto("/contractors");
  const main = page.getByRole("main");
  const openFilters = main.getByRole("button", { name: t.mobile.filters, exact: true });
  await expect(openFilters).toHaveAttribute("data-state", "closed");
  await openFilters.click();
  const filterPanel = page.getByRole("dialog", { name: t.mobile.filters });
  await choose(page, filterPanel, p.source, "Рекомендація");
  await choose(page, filterPanel, p.designerResources, p.designerResourceKinds.textures);
  await choose(page, filterPanel, p.projectTitle, projectName);
  await choose(page, filterPanel, t.mobile.sortBy, t.filterSections.sortProjects);
  await expect(main.locator("[data-contractor-row]:visible")).toHaveCount(1);
  await expect(main.getByRole("link", { name: polishName, exact: true })).toBeVisible();
  await page.screenshot({ style: captureStyle, path: testInfo.outputPath("expanded-filters.png"), animations: "disabled" });
  await page.keyboard.press("Escape");

  const menu = main.getByRole("button", { name: t.actions, exact: true });
  await menu.click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: t.csv.export, exact: true }).click();
  const download = await downloadPromise;
  const path = testInfo.outputPath("filtered-export.csv");
  await download.saveAs(path);
  const exported = await readFile(path, "utf8");
  expect(exported).toMatch(/^\uFEFFname;category;subcategory;emails;phone;/u);
  expect(exported).toContain(polishName);
  expect(exported).not.toContain(localName);
  expect(exported).toContain("designer_resources");
  expect(exported).not.toContain("commissions");

  await menu.click();
  await page.getByRole("button", { name: t.csv.import, exact: true }).click();
  const importer = page.getByRole("dialog", { name: t.csv.import });
  const contents = [
    "name,category,emails,phone",
    "Антикварна дільниця CSV,Контрольна категорія,csv@example.test,+48600111222",
    "Повторний запис,Контрольна категорія,sales@example.test,",
    "Помилка пошти,Контрольна категорія,bad,",
  ].join("\n");
  const file = { name: "test.csv", mimeType: "text/csv", buffer: Buffer.from(contents) };
  await importer.getByLabel(t.csv.file).setInputFiles(file);
  await expect(importer.getByText(t.csv.issues.duplicate, { exact: false })).toBeVisible();
  await expect(importer.getByText(t.csv.issues.invalid, { exact: false })).toBeVisible();
  expect(localSql(`select count(*) from public.contractors where category_id=${sqlId(categoryId)} and name='Антикварна дільниця CSV';`)).toBe("0");
  await importer.screenshot({ style: captureStyle, path: testInfo.outputPath("csv-preview.png"), animations: "disabled" });
  await importer.getByRole("button", { name: t.csv.confirm.replace("{count}", "1") }).click();
  await expect(importer.getByRole("status")).toHaveText(t.csv.success.replace("{count}", "1"));
  expect(localSql(`select phone from public.contractors where category_id=${sqlId(categoryId)} and name='Антикварна дільниця CSV';`)).toBe("+48600111222");
  await importer.getByLabel(t.csv.file).setInputFiles(file);
  await expect(importer.getByText("Антикварна дільниця CSV", { exact: true })).toBeVisible();
  await expect(importer.getByRole("button", { name: /Імпортувати ·/u })).toHaveCount(0);
});

test.describe("narrow touch profile", () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 720 } });

  test("opens a person directly and preserves optional phone values on a narrow touch screen", async ({ page }) => {
    localSql(`update public.contractors set phone='481234567' where id=${sqlId(showroomId)};`);
    await signIn(page, accounts[0]);
    await page.goto(`/contractors/${showroomId}`);
    await page.getByRole("button", { name: t.edit, exact: true }).tap();
    const add = page.getByRole("button", { name: p.addPersonShort, exact: true });
    await expect(add).toBeInViewport();
    await add.tap();
    const editor = page.getByRole("dialog", { name: p.person, exact: true });
    await expect(editor.getByRole("textbox", { name: p.contactName })).toBeFocused();
    await expect(editor.getByRole("button", { name: p.saveContractor })).toBeInViewport();
    const personPhone = editor.getByRole("textbox", { name: t.form.phone });
    await personPhone.tap();
    await expect(personPhone).toHaveValue("+");
    await personPhone.pressSequentially("0671234567");
    await expect(personPhone).toHaveValue("0671234567");
    await personPhone.press("Control+a");
    await personPhone.press("Backspace");
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.evaluate(() => navigator.clipboard.writeText("+441234567890123456"));
    await personPhone.press("Control+v");
    await expect(editor.getByRole("alert")).toHaveText(p.phoneOverflow);
    await personPhone.press("Backspace");
    await expect(editor.getByRole("alert")).toBeHidden();
    for (const number of ["600123456", "481234567"]) {
      await page.evaluate(value => navigator.clipboard.writeText(value), number);
      await personPhone.press("Control+v");
      await expect(personPhone).toHaveValue(number);
      await personPhone.press("Control+a");
      await personPhone.press("Backspace");
    }
    await editor.getByRole("button", { name: p.toCompany }).tap();
    await expect(add).toBeFocused();
    const company = page.getByRole("dialog", { name: t.form.editTitle });
    await company.getByText(p.companyContacts, { exact: true }).tap();
    const companyPhone = company.getByRole("textbox", { name: t.form.phone });
    await expect(companyPhone).toHaveValue("481234567");
    await companyPhone.focus();
    await companyPhone.press("End");
    await companyPhone.pressSequentially("8");
    await expect(companyPhone).toHaveValue("4812345678");
    await companyPhone.press("Control+a");
    await companyPhone.press("Backspace");
    await companyPhone.press("Enter");
    await expect(company).toBeHidden();
    expect(localSql(`select phone is null from public.contractors where id=${sqlId(showroomId)};`)).toBe("t");
    await assertViewport(page);
  });

  test("rates a sparse contractor by touch and clears the saved rating", async ({ page }, testInfo) => {
    await signIn(page, accounts[0]);
    await page.goto(`/contractors/${showroomId}`);
    await page.evaluate(() => localStorage.setItem("studioflow-theme", "dark"));
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const resources = page.getByRole("region", { name: p.designerResources });
    await resources.getByRole("button", { name: p.editDesignerResources }).tap();
    await resources.getByRole("checkbox", { name: p.designerResourceKinds.textures }).tap();
    await assertViewport(page);
    await resources.screenshot({ style: captureStyle, path: testInfo.outputPath("inline-resources-mobile.png") });
    await resources.getByRole("button", { name: t.save, exact: true }).tap();
    await expect(resources.getByRole("listitem").filter({ hasText: p.designerResourceKinds.textures })).toContainText(p.onStudioDrive);
    const rating = page.locator("section").filter({ has: page.getByRole("heading", { name: p.rating, exact: true }) }).last();
    const quality = rating.getByRole("radiogroup", { name: p.criteria.quality, exact: true });
    await quality.getByRole("radio").nth(3).tap();
    await expect(quality.getByRole("radio").nth(3)).toBeChecked();
    await expect(quality.locator("svg[data-filled=\"true\"]")).toHaveCount(4);
    await assertViewport(page);
    await rating.screenshot({ style: captureStyle, path: testInfo.outputPath("touch-star-rating.png") });
    await rating.getByRole("button", { name: t.save, exact: true }).tap();
    await expect(rating.getByText("4,0 / 5", { exact: true })).toBeVisible();
    const average = rating.getByRole("img", { name: `${p.averageRating} 4,0 / 5 · 1 оцінка` });
    await expect(average).toBeVisible();
    const headingBox = await rating.getByRole("heading", { name: p.rating, exact: true }).boundingBox();
    const averageBox = await average.boundingBox();
    if (!headingBox || !averageBox) throw new Error("Rating header is missing");
    expect(Math.abs(headingBox.y + headingBox.height / 2 - averageBox.y - averageBox.height / 2)).toBeLessThanOrEqual(1);
    expect(averageBox.x).toBeGreaterThan(headingBox.x + headingBox.width);
    await rating.screenshot({ style: captureStyle, path: testInfo.outputPath("mobile-rating-summary.png") });
    await page.goto("/contractors");
    const showroomRow = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: "Forma Studio", exact: true }) });
    await expect(showroomRow.getByRole("img", { name: `${p.averageRating} 4,0 / 5 · 1 оцінка` })).toBeVisible();
    await page.goto(`/contractors/${showroomId}`);
    await rating.getByRole("button", { name: p.clearRating }).tap();
    await expect(rating.getByRole("button", { name: t.save, exact: true })).toBeDisabled();
    await expect(average).toHaveCount(0);
    await expect(quality.locator("input:checked")).toHaveCount(0);
    await page.setViewportSize({ width: 1440, height: 960 });
    await page.screenshot({ style: captureStyle, path: testInfo.outputPath("sparse-profile-dark.png"), fullPage: true });
  });
});
