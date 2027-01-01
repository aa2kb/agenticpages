import { findTool } from "./find-tool.ts";
import { isRecord } from "./is-record.ts";
import { runCommand } from "./run-command.ts";
import { safeFixes } from "./safe-fixes.ts";

const withoutFix: ReadonlySet<unknown> = new Set(["none", "pending"]);

/** Lists the rules of the installed linter whose rewrite was not reviewed, or was refused. */
export async function listManualFixes(): Promise<readonly string[]> {
  const command = { args: ["--rules", "-f", "json"], folder: import.meta.dirname };
  const { output } = await runCommand({ ...command, program: findTool("oxlint") });
  const rules: unknown = JSON.parse(output);
  if (!Array.isArray(rules)) throw new TypeError("The linter did not list its rules.");
  return rules
    .filter((rule) => isRecord(rule))
    .filter(({ fix }) => !withoutFix.has(fix))
    .map(({ scope, value }) => `${String(scope).replaceAll("_", "-")}/${String(value)}`)
    .filter((name) => !safeFixes.has(name));
}
