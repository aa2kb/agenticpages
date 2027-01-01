import { listLinterRules } from "./list-linter-rules.ts";
import { safeFixes } from "./safe-fixes.ts";

const withoutFix: ReadonlySet<unknown> = new Set(["none", "pending"]);

/** Lists the rules of the installed linter whose rewrite was not reviewed, or was refused. */
export async function listManualFixes(): Promise<readonly string[]> {
  const rules = await listLinterRules();
  return rules
    .filter(({ fix }) => !withoutFix.has(fix))
    .map(({ name }) => name)
    .filter((name) => !safeFixes.has(name));
}
