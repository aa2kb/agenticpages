import { defineConfig, mergeConfig } from "vitest/config";

import viteConfig from "./vite.config";

// The API tests live here, those of one function beside it; the CLI tests (../cli/tests) run against the same in-process Worker.
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: { include: ["lib/**/*.test.ts", "tests/**/*.test.ts", "../cli/tests/**/*.test.ts"] },
  }),
);
