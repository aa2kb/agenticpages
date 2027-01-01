import { existsSync } from "node:fs";
import { join } from "node:path";

/** The two lists a repository keeps about its own code. */
export type ListName = "lint-exceptions.json" | "lint-known-problems.json";

/** Finds where a repository keeps a list: in ops/ when it has one, otherwise in scripts/. */
export function findListPath(root: string, name: ListName): string {
  return join(existsSync(join(root, "ops")) ? "ops" : "scripts", name);
}
