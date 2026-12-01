import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import en from "../../messages/en.json";
import uk from "../../messages/uk.json";
import { addCalendarDays } from "../../src/lib/calendar";
import { getKyivDateOnly } from "../../src/lib/validation/project";
import type { Database } from "../../src/types/database.types";

const config = z.object({
  EQUIPMENT_TEST_SUPABASE_URL: z.url(),
  EQUIPMENT_TEST_SERVICE_KEY: z.string(),
  EQUIPMENT_TEST_PUBLISHABLE_KEY: z.string(),
}).parse(process.env);
if (!["localhost", "127.0.0.1"].includes(new URL(config.EQUIPMENT_TEST_SUPABASE_URL).hostname)) {
  throw new Error("Birthday browser fixtures require local Supabase");
}

const auth = { persistSession: false, autoRefreshToken: false };
const service = createClient<Database>(config.EQUIPMENT_TEST_SUPABASE_URL, config.EQUIPMENT_TEST_SERVICE_KEY, { auth });
const studio = { id: randomUUID(), name: "Juniper Studio" };
const otherStudio = { id: randomUUID(), name: "Cedar Studio" };
const quietStudio = { id: randomUUID(), name: "Willow Studio" };
const studios = [studio, otherStudio, quietStudio];

function makeActor(name: string, studioId: string, daysAgo: number, role: "admin" | "employee" = "employee") {
  return { id: "", name, studioId, daysAgo, role, email: `birthday-${randomUUID()}@example.test`, password: `Ui-${randomUUID()}` };
}

const today = makeActor("Sam Avery", studio.id, 0);
const teammate = makeActor("Robin Morgan", studio.id, 0);
const belated = makeActor("Марта Левко", studio.id, 7, "admin");
const outsider = makeActor("Outside Celebrant", otherStudio.id, 0);
const ordinary = makeActor("Normal Day", quietStudio.id, 8);
const simultaneous = makeActor("Parallel Visitor", otherStudio.id, 0);
const actors = [today, teammate, belated, outsider, ordinary, simultaneous];

test.beforeAll(async () => {
  await service.from("studios").insert(studios).throwOnError();
  const date = getKyivDateOnly();
  for (const actor of actors) {
    const result = await service.auth.admin.createUser({ email: actor.email, password: actor.password, email_confirm: true });
    if (result.error) throw result.error;
    actor.id = result.data.user.id;
    await service.from("profiles").upsert({
      id: actor.id, email: actor.email, full_name: actor.name, system_role: actor.role,
      is_active: true, birth_date: `2000${addCalendarDays(date, -actor.daysAgo).slice(4)}`,
    }).throwOnError();
    await service.from("studio_members").insert({
      studio_id: actor.studioId, user_id: actor.id, system_role: actor.role, is_active: true,
    }).throwOnError();
  }
});

test.afterAll(async () => {
  const ids = studios.map(({ id }) => `'${z.uuid().parse(id)}'`).join(", ");
  execFileSync("docker", ["exec", "-i", "supabase_db_design-manager", "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"],
    { input: `begin; set local session_replication_role=replica;
      delete from private.finance_labor_membership_events where studio_id in (${ids});
      set local session_replication_role=origin;
      delete from public.studios where id in (${ids}); commit;`, stdio: ["pipe", "ignore", "pipe"] });
  for (const actor of actors) {
    if (!actor.id) continue;
    const { error } = await service.auth.admin.deleteUser(actor.id);
    if (error) throw error;
  }
});

async function login(page: Page, actor: { email: string; password: string }, locale = "en", theme = "light") {
  await page.addInitScript((value) => localStorage.setItem("studioflow-theme", value), theme);
  await page.goto("/login");
  await page.context().addCookies([{ name: "studioflow-locale", value: locale, url: page.url() }]);
  await page.locator('input[type="email"]').fill(actor.email);
  await page.locator('input[type="password"]').fill(actor.password);
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard/);
}

test("today shows a personalized greeting, non-blocking confetti, a banner, and avatar hats", async ({ page, browser, baseURL }, testInfo) => {
  await login(page, today);
  const title = en.Birthday.todayTitle.replace("{name}", today.name);
  const greeting = page.getByRole("region", { name: title }).filter({ hasText: en.Birthday.signature.replace("{studio}", studio.name) });
  const banner = page.getByRole("region", { name: title }).filter({ hasText: en.Birthday.bannerMessage.replace("{studio}", studio.name) });
  const header = page.locator("[data-application-header]");
  const coworkerBirthdays = page.getByRole("region", { name: en.Birthday.coworkersTitle });
  const confetti = page.locator("canvas[data-birthday-confetti]");
  await expect(confetti).toBeAttached();
  await expect(greeting).toBeVisible();
  await expect(confetti).toHaveCSS("pointer-events", "none");
  expect(await confetti.evaluate((canvas) => Number(getComputedStyle(canvas.parentElement ?? canvas).zIndex)))
    .toBeGreaterThan(await greeting.evaluate((card) => Number(getComputedStyle(card.parentElement ?? card).zIndex)));
  const sampleConfetti = () => confetti.evaluate((canvas) => new Promise<{ airborne: number; floor: number }>((resolve) => requestAnimationFrame(() => {
    const sample = document.createElement("canvas");
    sample.width = 96;
    sample.height = 64;
    const brush = sample.getContext("2d");
    if (!brush || !(canvas instanceof HTMLCanvasElement)) {
      resolve({ airborne: 0, floor: 0 });
      return;
    }
    brush.drawImage(canvas, 0, 0, sample.width, sample.height);
    const { data } = brush.getImageData(0, 0, sample.width, sample.height);
    const upperRows = Math.floor(sample.height * 2 / 3);
    let airborne = 0;
    let floor = 0;
    for (let pixel = 0; pixel < sample.width * sample.height; pixel += 1) {
      if (data[pixel * 4 + 3] <= 65) continue;
      const row = Math.floor(pixel / sample.width);
      if (row < upperRows) airborne += 1;
      if (row >= sample.height - 4) floor += 1;
    }
    resolve({ airborne: airborne / (sample.width * upperRows), floor: floor / (sample.width * 4) });
  })));
  await expect.poll(async () => (await sampleConfetti()).airborne).toBeGreaterThan(0.012);
  await page.screenshot({ path: testInfo.outputPath("birthday-confetti.png"), style: "nextjs-portal { display: none }" });
  await expect(greeting).toBeVisible();
  const rect = await greeting.boundingBox();
  const viewport = page.viewportSize();
  expect(rect && viewport && Math.abs(rect.x + rect.width / 2 - viewport.width / 2)).toBeLessThan(2);
  expect(rect && viewport && Math.abs(rect.y + rect.height / 2 - viewport.height / 2)).toBeLessThan(10);
  await expect(greeting.getByRole("heading")).toHaveCSS("font-family", /Unbounded/);
  await expect(confetti).toBeAttached();
  await page.screenshot({ path: testInfo.outputPath("birthday-confetti-drift.png"), style: "nextjs-portal { display: none }" });
  const close = greeting.getByRole("button", { name: en.Birthday.dismiss });
  const skipLink = page.getByRole("link", { name: en.Common.skipToContent });
  await skipLink.focus();
  await page.keyboard.press("Tab");
  await expect(close).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(skipLink).toBeFocused();
  await skipLink.blur();
  await expect(banner).toBeVisible();
  const headerHat = header.locator('[data-birthday-hat="header"]');
  await expect(headerHat).toBeVisible();
  const headerPlacement = await headerHat.evaluate((hat) => {
    if (!hat.parentElement) throw new Error("Birthday hat must have an avatar");
    const bounds = hat.getBoundingClientRect();
    const avatar = hat.parentElement.getBoundingClientRect();
    return { rise: avatar.top - bounds.top, height: bounds.height, top: bounds.top };
  });
  expect(headerPlacement.top).toBeGreaterThanOrEqual(0);
  expect(headerPlacement.rise).toBeGreaterThan(headerPlacement.height / 2);
  await expect(coworkerBirthdays.getByRole("link")).toHaveCount(1);
  const teammateLink = coworkerBirthdays.getByRole("link", { name: teammate.name, exact: true });
  await expect(teammateLink).toBeVisible();
  await greeting.hover();
  await expect.poll(async () => {
    const { airborne, floor } = await sampleConfetti();
    return airborne < 0.012 ? floor : 0;
  }).toBeGreaterThan(0.12);
  await page.screenshot({ path: testInfo.outputPath("birthday-confetti-floor.png"), style: "nextjs-portal { display: none }" });
  await expect(confetti).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("birthday-light-desktop.png"), style: "nextjs-portal { display: none }" });
  await header.getByRole("button", { name: en.Account.themeSwitch.replace("{theme}", en.Account.dark) }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.screenshot({ path: testInfo.outputPath("birthday-dark-desktop.png"), style: "nextjs-portal { display: none }" });
  await teammateLink.click();
  await expect(page).toHaveURL(`/team/${teammate.id}`);
  await expect(page.locator("section").filter({ has: page.getByRole("heading", { name: teammate.name, exact: true }) }).locator("[data-birthday-hat]")).toBeVisible();
  await expect(greeting).toBeVisible();

  await close.focus();
  await expect(close).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(greeting).toBeHidden();
  await expect(page.locator("#main-content")).toBeFocused();
  await page.goto("/dashboard");
  await expect(banner).toBeVisible();
  await expect(greeting).toBeHidden();
  await page.reload();
  await expect(banner).toBeVisible();
  await expect(greeting).toBeHidden();

  await header.getByRole("link", { name: en.Account.viewProfile }).click();
  const profileHat = page.getByRole("button", { name: en.Account.editProfilePhoto }).locator('[data-birthday-hat="profile"]');
  await expect(profileHat).toBeVisible();
  const portraitPlacement = await profileHat.evaluate((hat) => {
    if (!hat.parentElement) throw new Error("Birthday hat must have an avatar");
    const bounds = hat.getBoundingClientRect();
    const avatar = hat.parentElement.getBoundingClientRect();
    return { rise: avatar.top - bounds.top, width: bounds.width, avatarWidth: avatar.width };
  });
  expect(portraitPlacement.rise).toBeGreaterThan(50);
  expect(portraitPlacement.width / portraitPlacement.avatarWidth).toBeGreaterThan(0.3);
  await page.screenshot({ path: testInfo.outputPath("birthday-profile.png"), style: "nextjs-portal { display: none }" });
  await page.goto("/team");
  await expect(page.getByRole("article").filter({ hasText: teammate.name }).locator("[data-birthday-hat]")).toBeVisible();

  const otherDevice = await browser.newContext({ baseURL });
  try {
    const anotherVisit = await otherDevice.newPage();
    await login(anotherVisit, today);
    await expect(anotherVisit.locator("[data-application-header] [data-birthday-hat]")).toBeVisible();
    await expect(anotherVisit.getByRole("button", { name: en.Birthday.dismiss })).toHaveCount(0);
    await expect(anotherVisit.getByText(en.Birthday.bannerMessage.replace("{studio}", studio.name))).toBeVisible();
  } finally {
    await otherDevice.close();
  }
});

test("day 7 shows a localized belated greeting and two coworkers on dark mobile with reduced motion", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await login(page, belated, "uk", "dark");
  const greeting = page.getByRole("region", { name: uk.Birthday.belatedTitle.replace("{name}", belated.name) });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(greeting).toBeVisible();
  await expect(greeting).toContainText(uk.Birthday.signature.replace("{studio}", studio.name));
  const rect = await greeting.boundingBox();
  expect(rect && Math.abs(rect.x + rect.width / 2 - 195)).toBeLessThan(2);
  expect(rect && Math.abs(rect.y + rect.height / 2 - 422)).toBeLessThan(10);
  await expect(page.locator("[data-birthday-confetti]")).toHaveCount(0);
  await expect(page.locator("[data-application-header] [data-birthday-hat]")).toHaveCount(0);
  const list = page.getByRole("region", { name: uk.Birthday.coworkersTitle });
  await expect(list.getByRole("link")).toHaveCount(2);
  await expect(list.getByRole("link", { name: today.name })).toBeVisible();
  await expect(list.getByRole("link", { name: teammate.name })).toBeVisible();
  await expect(page.getByText(outsider.name)).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: testInfo.outputPath("belated-dark-mobile.png"), style: "nextjs-portal { display: none }" });
  await greeting.getByRole("button", { name: uk.Birthday.dismiss }).click();
  await expect(greeting).toBeHidden();
  await page.reload();
  await expect(list).toBeVisible();
  await expect(greeting).toHaveCount(0);
});

test("the greeting waits while focused and dismisses itself when left idle", async ({ page }) => {
  await page.clock.install();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await login(page, teammate);
  const greeting = page.getByRole("region", { name: en.Birthday.todayTitle.replace("{name}", teammate.name) })
    .filter({ hasText: en.Birthday.signature.replace("{studio}", studio.name) });
  await expect(greeting).toBeVisible();
  const close = greeting.getByRole("button", { name: en.Birthday.dismiss });
  await close.focus();
  await page.clock.fastForward(13_000);
  await expect(greeting).toBeVisible();
  await page.getByRole("link", { name: en.Common.skipToContent }).focus();
  await page.clock.fastForward(13_000);
  await expect(greeting).toBeHidden();
  await expect(page.locator("#dashboard-birthday-title")).toBeVisible();
});

test("an ordinary day has no celebration UI in a studio without birthdays", async ({ page }) => {
  await login(page, ordinary);
  await expect(page.getByRole("heading", { name: en.Dashboard.title })).toBeVisible();
  await expect(page.getByRole("button", { name: en.Birthday.dismiss })).toHaveCount(0);
  await expect(page.getByRole("region", { name: en.Birthday.coworkersTitle })).toHaveCount(0);
  await expect(page.locator("[data-birthday-hat], [data-birthday-confetti]")).toHaveCount(0);
});

test("two concurrent authenticated sessions can claim the occurrence only once", async () => {
  const devices = [0, 1].map(() => createClient<Database>(config.EQUIPMENT_TEST_SUPABASE_URL, config.EQUIPMENT_TEST_PUBLISHABLE_KEY, { auth }));
  await Promise.all(devices.map(async (device) => {
    const result = await device.auth.signInWithPassword({ email: simultaneous.email, password: simultaneous.password });
    if (result.error) throw result.error;
  }));
  const claims = await Promise.all(devices.map((device) =>
    device.rpc("claim_birthday_greeting", { p_studio_id: simultaneous.studioId }).throwOnError()
  ));
  expect(claims.flatMap(({ data }) => data ?? [])).toEqual([{ occasion: "today" }]);
});
