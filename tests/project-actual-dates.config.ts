import { playwrightOutputDir } from "./helpers/local-artifacts.cjs";
import config from "./statistics.config";

export default { ...config, outputDir: playwrightOutputDir("project-actual-dates"), testMatch: "**/project-actual-dates.spec.ts", use: { ...config.use, actionTimeout: 10_000 } };
