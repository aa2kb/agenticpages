import { readFileSync } from "node:fs";
import { join, posix } from "node:path";

const projectFile = /(?:^|\/)tsconfig(?:\.[\w-]+)*\.json$/u;
const metadataOption = /"emitDecoratorMetadata"\s*:\s*true/u;
const typeImports = "typescript/consistent-type-imports";

type RuleOverride = {
  readonly files: readonly string[];
  readonly rules: Readonly<Record<string, "off">>;
};

/**
 * Lists the folders where the rule for type imports is off. Their compiler writes the types of a
 * constructor into the code, as NestJS needs, and a type import takes those types away.
 */
export function listMetadataOverrides(
  root: string,
  files: readonly string[],
): readonly RuleOverride[] {
  const folders = files
    .filter((file) => projectFile.test(file))
    .filter((file) => metadataOption.test(readFileSync(join(root, file), "utf8")))
    .map((file) => posix.join(posix.dirname(file), "**"));
  const unique = [...new Set(folders)];
  return unique.length === 0 ? [] : [{ files: unique, rules: { [typeImports]: "off" } }];
}
