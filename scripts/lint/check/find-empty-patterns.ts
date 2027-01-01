import { statSync } from "node:fs";
import { join, matchesGlob } from "node:path";

import type { Problem } from "./problem.ts";
import type { Repository } from "./repository.ts";

/** Lists the files under a submodule as one name, because Git only knows its folder. */
function listSubmoduleFiles({ files, root }: Repository): readonly string[] {
  return files
    .filter((file) => statSync(join(root, file)).isDirectory())
    .map((folder) => join(folder, "file"));
}

/** Finds ignore patterns that skip no file, and would hide the files that are added later. */
export function findEmptyPatterns(repository: Repository): readonly Problem[] {
  const skipped = [...repository.skipped, ...listSubmoduleFiles(repository)];
  return repository.ignored
    .filter((pattern) => !skipped.some((file) => matchesGlob(file, pattern)))
    .map((pattern) => ({
      file: ".oxlintrc.json",
      line: 1,
      message: `"${pattern}" skips no file, and would hide files that are added later. Remove it from "ignorePatterns" and from the exceptions list.`,
      rule: "exceptions",
      weight: 1,
    }));
}
