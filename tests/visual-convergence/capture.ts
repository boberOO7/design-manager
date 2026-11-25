import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page, type TestInfo } from "@playwright/test";
import { evidenceSchema, type Evidence, type VisualCase } from "./run";

export async function captureVisualCase(
  page: Page,
  info: TestInfo,
  visualCase: VisualCase,
  browser: string,
  prepare: (check: (id: string, assertion: () => Promise<unknown>) => Promise<void>) => Promise<{ target?: Locator; afterCapture?: () => Promise<void> }>,
  screenshotStyle?: string,
) {
  const directory = process.env.VISUAL_CONVERGENCE_ATTEMPT;
  if (!directory) throw new Error("Run this test through the Visual Convergence command");
  const baselineDir = process.env.VISUAL_CONVERGENCE_BASELINE;
  const { id, route, state, viewport, theme, locale } = visualCase;
  const signature = JSON.stringify({ route, state, viewport, theme, locale, browser, platform: process.platform, scale: "css" });
  const evidence: Evidence = { caseId: id, iteration: Number(process.env.VISUAL_CONVERGENCE_ITERATION), signature, browser, checks: [] };
  const check = async (criterion: string, assertion: () => Promise<unknown>) => {
    try {
      await assertion();
      evidence.checks.push({ criterion, status: "pass" });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      evidence.checks.push({ criterion, status: "fail", detail: message.replace(/\x1b\[[0-9;]*m/g, "").slice(0, 1600) });
    }
  };

  await check("capture", async () => {
    const { target, afterCapture } = await prepare(check);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const options = { animations: "disabled", caret: "hide", scale: "css", style: screenshotStyle } as const;
    const contextPath = join(directory, target ? id + "-context.png" : id + ".png");
    await page.screenshot({ ...options, path: contextPath });
    evidence.contextScreenshot = contextPath;
    const currentPath = join(directory, id + ".png");
    const image = target ? await target.screenshot({ ...options, path: currentPath }) : readFileSync(contextPath);
    evidence.screenshot = currentPath;

    if (baselineDir && visualCase.comparison === "pixel") {
      await check("pixel", async () => {
        const reference = evidenceSchema.parse(JSON.parse(readFileSync(join(baselineDir, id + ".json"), "utf8")));
        if (reference.caseId !== id || reference.signature !== signature || !reference.screenshot) {
          throw new Error("Baseline matrix or browser does not match this capture");
        }
        const name = id + ".png";
        evidence.baseline = info.snapshotPath(name, { kind: "snapshot" });
        try {
          await expect(image).toMatchSnapshot(name, { threshold: 0, maxDiffPixels: 0 });
        } finally {
          const diff = info.attachments.find((item) => item.name.startsWith(id + "-diff") && item.path);
          if (diff?.path) {
            evidence.diff = join(directory, id + "-diff.png");
            copyFileSync(diff.path, evidence.diff);
          }
        }
      });
    }
    await afterCapture?.();
  });

  writeFileSync(join(directory, id + ".json"), JSON.stringify(evidenceSchema.parse(evidence), null, 2) + "\n");
}
