/** Every check of this repo, one after another. It stops at the first that fails. Usage: node scripts/check.ts */
import { spawnSync } from "node:child_process";

const steps = [
  ["node", "scripts/check-root.ts"],
  ["node", "scripts/check-workflows.ts"],
  ["node", "scripts/check-no-paid-ui.ts"],
  ["pnpm", "install", "--frozen-lockfile"],
  ["pnpm", "lint"],
  ["pnpm", "typecheck"],
  ["pnpm", "test"],
  ["pnpm", "gen:cli-docs", "--check"],
] as const;

for (const [program, ...args] of steps) {
  const cwd = new URL("..", import.meta.url);
  const { error, status } = spawnSync(program, args, { cwd, stdio: "inherit" });
  if (error) throw error;
  if (status !== 0) process.exit(status ?? 1);
}
