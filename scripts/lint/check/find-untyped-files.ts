import type { Problem } from "./problem.ts";
import type { Repository } from "./repository.ts";

const javaScript = /\.[cm]?jsx?$/u;

/** Refuses JavaScript: every file is TypeScript, so that the compiler checks it. */
export function findUntypedFiles({ files }: Repository): readonly Problem[] {
  return files
    .filter((file) => javaScript.test(file))
    .map((file) => ({
      file,
      line: 1,
      message: "This file has no types. Write it in TypeScript.",
      rule: "typescript-only",
      weight: 1,
    }));
}
