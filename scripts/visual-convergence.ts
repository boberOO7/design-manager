import { spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { sidebarCases } from "../tests/visual-convergence/sidebar";
import { addReview, evidenceSchema, id, latestEvidence, reviewSchema, runSchema, summarize, type Run } from "../tests/visual-convergence/run";
import { artifactRoot, resolveArtifactDirectory, studioFlowRoot } from "../tests/helpers/local-artifacts.cjs";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    implementation: { type: "string" },
    baseline: { type: "string" },
    only: { type: "string", multiple: true },
  },
});
const [command, output, input] = positionals;
const readJson = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));

function outputDirectory(path: string | undefined) {
  if (!path) throw new Error("Provide a run directory inside tmp/");
  const directory = resolveArtifactDirectory(path);
  if (directory === join(artifactRoot, "visual-convergence.lock")) {
    throw new Error("Visual Convergence run directories belong inside tmp/");
  }
  return directory;
}

function readRun(directory: string) {
  return runSchema.parse(readJson(join(directory, "run.json")));
}

function writeRun(directory: string, run: Run) {
  const file = join(directory, "run.json");
  writeFileSync(file + ".next", JSON.stringify({ ...run, ...summarize(run) }, null, 2) + "\n");
  renameSync(file + ".next", file);
}

function capture(directory: string) {
  const exists = existsSync(join(directory, "run.json"));
  if (exists && (values.implementation || values.baseline)) {
    throw new Error("Implementation and baseline are fixed after the initial capture");
  }
  const baseURL = process.env.PLAYWRIGHT_BASE_URL;
  if (!baseURL || !["http:", "https:"].includes(new URL(baseURL).protocol) ||
      !["127.0.0.1", "localhost"].includes(new URL(baseURL).hostname)) {
    throw new Error("Set PLAYWRIGHT_BASE_URL to the existing local StudioFlow app");
  }
  const baseline = values.baseline ? resolve(studioFlowRoot, values.baseline) : null;
  if (baseline && !existsSync(baseline)) throw new Error("Baseline iteration directory does not exist");
  const run: Run = exists ? readRun(directory) : {
    version: 1, iteration: 0, maxFixRounds: 2,
    implementation: id.parse(values.implementation ?? "studioflow"),
    baseURL, baseline, attempts: [], evidence: [], reviews: [],
    cases: sidebarCases.map((entry) => ({
      ...entry,
      criteria: baseline && entry.comparison === "pixel"
        ? [...entry.criteria, { id: "pixel", kind: "pixel", description: "Match the explicit comparable baseline." }]
        : entry.criteria,
    })),
  };
  if (run.baseURL !== baseURL) throw new Error("Keep the same local endpoint for all iterations of a run");
  if (run.attempts.at(-1)?.status === "running") {
    throw new Error("This run was interrupted during capture. Retain it as evidence and start a new run directory.");
  }
  const allCases = run.cases.map((entry) => entry.id);
  if (!exists && values.only) throw new Error("Capture the full matrix initially. Use --only on fix rounds.");
  if (exists && !values.only?.length) throw new Error("Use --only <case-id> for each affected case");
  const caseIds = [...new Set(values.only ?? allCases)];
  for (const caseId of caseIds) {
    if (!allCases.includes(caseId) || !sidebarCases.some((entry) => entry.id === caseId)) {
      throw new Error("Unknown case: " + caseId);
    }
  }
  const iteration = run.attempts.length;
  if (iteration > run.maxFixRounds) throw new Error("Fix-round limit reached. Inspect the remaining defects in run.json.");
  const artifacts = join(directory, "iteration-" + iteration);
  mkdirSync(directory, { recursive: true });
  mkdirSync(artifacts);
  run.iteration = iteration;
  const attempt: Run["attempts"][number] = { iteration, caseIds, status: "running" };
  run.attempts.push(attempt);
  writeRun(directory, run);

  const result = spawnSync("pnpm", ["exec", "playwright", "test", "--config", "tests/visual-convergence.config.ts", "--grep", "Visual Convergence", "--reporter", "line"], {
    cwd: studioFlowRoot,
    stdio: "inherit",
    env: {
      ...process.env,
      VISUAL_CONVERGENCE_ATTEMPT: artifacts,
      VISUAL_CONVERGENCE_BASELINE: run.baseline ?? "",
      VISUAL_CONVERGENCE_CASES: caseIds.join(","),
      VISUAL_CONVERGENCE_ITERATION: String(iteration),
    },
  });
  attempt.status = result.status === 0 ? "complete" : "error";
  try {
    for (const caseId of caseIds) {
      const file = join(artifacts, caseId + ".json");
      if (!existsSync(file)) {
        attempt.status = "error";
        continue;
      }
      const evidence = evidenceSchema.parse(readJson(file));
      if (evidence.caseId !== caseId || evidence.iteration !== iteration) throw new Error("Mismatched case evidence");
      run.evidence.push(evidence);
    }
  } catch (error) {
    attempt.status = "error";
    throw error;
  } finally {
    writeRun(directory, run);
  }
  const summary = summarize(run);
  process.exitCode = attempt.status === "error" || summary.defects.some((entry) => entry.status === "fail") ? 1 : 0;
  console.log(join(directory, "run.json"), summary.verdict);
}

function compare(left: Run, right: Run) {
  const semantics = (run: Run) => run.cases.map(({ criteria, comparison: _comparison, ...entry }) => ({
    ...entry,
    criteria: criteria.filter((criterion) => criterion.kind !== "pixel"),
  }));
  if (JSON.stringify(semantics(left)) !== JSON.stringify(semantics(right))) {
    throw new Error("Compare runs with the same semantic matrix");
  }
  return left.cases.map(({ id }) => ({
    caseId: id,
    implementations: [left, right].map((run) => ({
      implementation: run.implementation,
      screenshot: latestEvidence(run, id)?.contextScreenshot,
      verdicts: summarize(run).caseVerdicts.find((entry) => entry.caseId === id)?.criteria,
    })),
  }));
}

try {
  const directory = outputDirectory(output);
  if (command === "status") {
    const summary = summarize(readRun(directory));
    console.log(JSON.stringify(summary, null, 2));
    process.exitCode = summary.verdict === "passed" ? 0 : 1;
  } else if (command === "compare") {
    console.log(JSON.stringify(compare(readRun(directory), readRun(outputDirectory(input))), null, 2));
  } else if (command === "capture" || command === "review") {
    mkdirSync(artifactRoot, { recursive: true });
    const lock = join(artifactRoot, "visual-convergence.lock");
    let lockFile: number;
    try {
      lockFile = openSync(lock, "wx");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      throw new Error("Another Visual Convergence operation holds " + lock);
    }
    try {
      writeFileSync(lockFile, String(process.pid) + "\n");
      if (command === "capture") {
        capture(directory);
      } else {
        if (!input) throw new Error("Provide the independent reviewer’s verdict JSON");
        const run = readRun(directory);
        addReview(run, reviewSchema.parse(readJson(resolve(studioFlowRoot, input))));
        writeRun(directory, run);
        console.log(join(directory, "run.json"), summarize(run).verdict);
      }
    } finally {
      closeSync(lockFile);
      rmSync(lock);
    }
  } else {
    throw new Error("Choose capture <run>, review <run> <verdict.json>, status <run>, or compare <run> <run>");
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
