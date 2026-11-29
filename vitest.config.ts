import { configDefaults, defineConfig } from "vitest/config";
import { fileURLToPath, URL } from "node:url";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    exclude: [...configDefaults.exclude, "tests/e2e/**", "tmp/**", ".local/**"],
    coverage: { reportsDirectory: fileURLToPath(new URL("./tmp/coverage", import.meta.url)) },
  },
});
