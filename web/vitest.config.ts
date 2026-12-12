import { defineConfig } from "vitest/config";

/**
 * The wizard's state machine and the demo recording are pure modules, so they are tested on their own
 * without mounting the page. The site build is a separate gate.
 */
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
  },
});
