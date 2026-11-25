import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["src/components/tasks/**/*.tsx"],
    rules: {
      "no-restricted-syntax": ["error", {
        selector: 'JSXOpeningElement:not([name.name="TaskSelectionButton"]):matches(:has(JSXAttribute[name.name="data-review-open"]), :has(JSXAttribute[name.name="data-task-card"]):has(JSXAttribute[name.name="aria-pressed"]))',
        message: "Use TaskSelectionButton for selectable task cards and review rows so mouse selection preserves keyboard focus.",
      }],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    ".agents/skills/**",
  ]),
]);

export default eslintConfig;
