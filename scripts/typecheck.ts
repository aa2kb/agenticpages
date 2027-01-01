/**
 * Typechecks the backend with `tsc`: API, middleware, crons, database, tests and the CLI tests must be clean.
 * Run: node scripts/typecheck.ts   (from the backend/ folder: pnpm typecheck)
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const backend = join(import.meta.dirname, "..", "backend");
const run = spawnSync("pnpm", ["exec", "tsc", "--pretty", "false"], {
  cwd: backend,
  encoding: "utf8",
});
if (run.status !== 0) {
  console.error(`${run.stdout}${run.stderr}`);
  console.error("Backend typecheck failed.");
  process.exit(run.status ?? 1);
}
console.log("backend typecheck passed.");
