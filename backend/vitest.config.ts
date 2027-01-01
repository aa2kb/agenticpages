import { defineConfig, mergeConfig } from "vitest/config";

import viteConfig from "./vite.config";

// The API tests live here; the CLI tests (../cli/tests) run against the same in-process Worker.
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: { include: ["tests/**/*.test.ts", "../cli/tests/**/*.test.ts"] },
  }),
);
