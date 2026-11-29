import { playwrightOutputDir } from "./helpers/local-artifacts.cjs";
import { defineConfig } from "@playwright/test";
import employeeProfileConfig from "./employee-profile.config";

// Focused profile settings checks reuse the running app and local Supabase.
export default defineConfig({ ...employeeProfileConfig, outputDir: playwrightOutputDir("profile-settings"), testMatch: "profile-shell.spec.ts", use: { ...employeeProfileConfig.use, actionTimeout: 10_000 } });
