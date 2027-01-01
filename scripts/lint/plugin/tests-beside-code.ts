import { existsSync } from "node:fs";

import type { Rule } from "./rule.ts";

const testSuffix = /\.(?:test|spec)\.[cm]?[jt]sx?$/u;
const wideTest = /\/(?:e2e|integration)\//u;
const message =
  "This test does not sit beside the code it tests. Move it there, or into an `integration` folder when it spans several parts or tests a route, page, cron or queue.";
const extensions: readonly string[] = [".ts", ".tsx", ".mts", ".js", ".mjs", ".jsx"];

/** Requires a test to sit beside the file it tests, unless it spans several parts. */
export const testsBesideCode: Rule = {
  create: (context) => ({
    Program(node): void {
      const { filename } = context;
      if (!testSuffix.test(filename) || wideTest.test(filename)) return;
      const source = filename.replace(testSuffix, "");
      if (extensions.some((extension) => existsSync(`${source}${extension}`))) return;
      context.report({ message, node });
    },
  }),
};
