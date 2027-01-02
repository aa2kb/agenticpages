import type { Problem } from "./problem.ts";
import type { Repository } from "./repository.ts";

const otherLanguage = /\.(?:[cm]?jsx?|pyi?|ipynb)$/u;

/** Refuses JavaScript and Python: every file is TypeScript, so that the compiler checks it. */
export function findUntypedFiles({ files }: Repository): readonly Problem[] {
  return files
    .filter((file) => otherLanguage.test(file))
    .map((file) => ({
      file,
      line: 1,
      message:
        "All our code is TypeScript, so that the compiler checks it. Write this file in TypeScript.",
      rule: "typescript-only",
      weight: 1,
    }));
}
