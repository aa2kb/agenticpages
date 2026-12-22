/**
 * Typechecks the backend with `tsc`.
 *
 * Void's generated route types import every page, and the pages (plus the sitemap and robots routes) build on the
 * landing page, blog and docs code of the private console repo (so does the blog RSS route). The console's own tsconfig checks those files with
 * all their imports, so this run ignores errors in them. Everything else (API, middleware, crons, database, tests,
 * CLI tests) must be clean.
 * Run: node scripts/typecheck.ts   (from the backend/ folder: pnpm typecheck)
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const backend = join(import.meta.dirname, "..", "backend");
const CHECKED_BY_CONSOLE = [/^pages\//, /^routes\/sitemap\.xml\.ts/, /^routes\/robots\.txt\.ts/, /^routes\/blog\/rss\.xml\.ts/];

const run = spawnSync("pnpm", ["exec", "tsc", "--pretty", "false"], { cwd: backend, encoding: "utf8" });
const lines = `${run.stdout}${run.stderr}`.split("\n");
const errors = lines.filter((l) => /\(\d+,\d+\): error TS\d+:/.test(l));
const real = errors.filter((l) => !CHECKED_BY_CONSOLE.some((re) => re.test(l)));
if (real.length > 0) {
  console.error(real.join("\n"));
  console.error(`\n${real.length} type error(s) in the backend.`);
  process.exit(1);
}
if (run.status !== 0 && errors.length === 0) {
  console.error(lines.join("\n"));
  process.exit(run.status ?? 1);
}
console.log(`backend typecheck passed (${errors.length} error(s) in console-built files are checked by the console tsconfig).`);
