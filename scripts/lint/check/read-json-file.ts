import { existsSync, readFileSync } from "node:fs";

/** Reads a JSON file, or nothing when it does not exist. The caller checks the shape. */
export function readJsonFile(path: string): unknown {
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as unknown) : undefined;
}
