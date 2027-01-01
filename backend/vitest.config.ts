import { defineConfig, mergeConfig } from "vitest/config";

import viteConfig from "./vite.config";

// The API tests live here, those of one function beside it; the CLI tests (../cli/tests) run against the same in-process Worker.
export default mergeConfig(
  viteConfig,
  defineConfig({
    // Other checks can keep this Mac busy, so a test gets longer than the default 5 seconds before it counts as stuck.
    test: {
      testTimeout: 30_000,
      include: ["lib/**/*.test.ts", "tests/**/*.test.ts", "../cli/tests/**/*.test.ts"],
    },
  }),
);
