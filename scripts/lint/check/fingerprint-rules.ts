import { createHash } from "node:crypto";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";

const lintFolder = join(import.meta.dirname, "..");
const ruleFiles: readonly string[] = [
  "plugin/*.ts",
  "rules.jsonc",
  "ruff.toml",
  "tsconfig.strict.json",
];

/** Gives this version of the rules a short code, which changes with every rule. */
export function fingerprintRules(): string {
  const hash = createHash("sha256");
  const files = globSync(ruleFiles, { cwd: lintFolder }).filter((file) => !file.includes(".test."));
  for (const file of files.toSorted()) hash.update(readFileSync(join(lintFolder, file)));
  return hash.digest("hex").slice(0, 12);
}
