import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "@mainspring/shared": path.resolve(import.meta.dirname, "../packages/shared/src/index.ts"),
    },
  },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
