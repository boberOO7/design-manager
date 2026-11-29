import { playwrightOutputDir } from "./helpers/local-artifacts.cjs";
import config from "./meta-leads.config";

// Exercise the existing local app; never start or reconfigure a dev server.
export default { ...config, outputDir: playwrightOutputDir("crm-lead-proposal"), testMatch: "crm-lead-proposal.spec.ts", use: { ...config.use, actionTimeout: 10_000 } };
