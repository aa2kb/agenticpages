import { join } from "node:path";

import { isRecord } from "./is-record.ts";
import { readJsonFile } from "./read-json-file.ts";

/** Reads the compiler settings that every TypeScript project must have. */
export function readStrictSettings(): ReadonlyMap<string, boolean> {
  const file = readJsonFile(join(import.meta.dirname, "..", "tsconfig.strict.json"));
  const settings = isRecord(file) && isRecord(file.compilerOptions) ? file.compilerOptions : {};
  return new Map(Object.entries(settings).map(([name, value]) => [name, value === true]));
}
