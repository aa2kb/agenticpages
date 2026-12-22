/**
 * Typechecks the backend with `tsc`.
 *
 * Void's generated route types import every page, and the docs pages (backend/pages/) build on the docs views of the
 * private landing repo. The landing repo's own tsconfig checks those files with all their imports, so this run ignores
 * errors in them. Everything else (API, middleware, crons, database, tests, CLI tests) must be clean.
 * Run: node scripts/typecheck.ts   (from the backend/ folder: pnpm typecheck)
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const backend = join(import.meta.dirname, "..", "backend");
const CHECKED_BY_LANDING = [/^pages\//];

const run = spawnSync("pnpm", ["exec", "tsc", "--pretty", "false"], { cwd: backend, encoding: "utf8" });
const lines = `${run.stdout}${run.stderr}`.split("\n");
const errors = lines.filter((l) => /\(\d+,\d+\): error TS\d+:/.test(l));
const real = errors.filter((l) => !CHECKED_BY_LANDING.some((re) => re.test(l)));
if (real.length > 0) {
  console.error(real.join("\n"));
  console.error(`\n${real.length} type error(s) in the backend.`);
  process.exit(1);
}
if (run.status !== 0 && errors.length === 0) {
  console.error(lines.join("\n"));
  process.exit(run.status ?? 1);
}
console.log(`backend typecheck passed (${errors.length} error(s) in the docs page files are checked by the landing tsconfig).`);
