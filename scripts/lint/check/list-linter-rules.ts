import { findTool } from "./find-tool.ts";
import { isRecord } from "./is-record.ts";
import { runCommand } from "./run-command.ts";

/** What the installed linter says about one of its rules. */
export type LinterRule = {
  readonly fix: unknown;
  readonly name: string;
  readonly needsTypes: boolean;
};

/** Lists every rule of the installed linter, with the names that the config uses. */
export async function listLinterRules(): Promise<readonly LinterRule[]> {
  const command = { args: ["--rules", "-f", "json"], folder: import.meta.dirname };
  const { output } = await runCommand({ ...command, program: findTool("oxlint") });
  const rules: unknown = JSON.parse(output);
  if (!Array.isArray(rules)) throw new TypeError("The linter did not list its rules.");
  return rules
    .filter((rule) => isRecord(rule))
    .map((rule) => ({
      fix: rule.fix,
      name: `${String(rule.scope).replaceAll("_", "-")}/${String(rule.value)}`,
      needsTypes: rule.type_aware === true,
    }));
}
