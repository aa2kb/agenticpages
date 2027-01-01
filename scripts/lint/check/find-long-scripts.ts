import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Problem } from "./problem.ts";
import type { Repository } from "./repository.ts";

const longest = 200;
const emptyOrComment = /^\s*(?:#|$)/u;

/** Refuses Python and shell scripts with more than 200 lines of code. */
export function findLongScripts({ files, root }: Repository): readonly Problem[] {
  return files
    .filter((file) => /\.(?:py|sh)$/u.test(file))
    .flatMap((file) => {
      const lines = readFileSync(join(root, file), "utf8").split("\n");
      const count = lines.filter((line) => !emptyOrComment.test(line)).length;
      if (count <= longest) return [];
      const message = `File has too many lines (${count}). Maximum allowed is ${longest}.`;
      return [{ file, line: 1, message, rule: "max-lines", weight: count - longest }];
    });
}
