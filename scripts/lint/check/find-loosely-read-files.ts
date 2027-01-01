import { dirname, join, normalize } from "node:path";

import type { CompiledProject } from "./compile-project.ts";
import { isRecord } from "./is-record.ts";
import type { Problem } from "./problem.ts";
import { readCommentedJson } from "./read-commented-json.ts";

type CompiledRepository = {
  /** The files of this repository that are ours. */
  readonly ours: ReadonlySet<string>;
  readonly projects: readonly CompiledProject[];
  readonly root: string;
};

const mainProject = /(?:^|\/)tsconfig\.json$/u;
const typeScript = /\.[cm]?tsx?$/u;

function readReferences(root: string, project: string): readonly string[] {
  const config = readCommentedJson(join(root, project));
  const references: unknown = isRecord(config) ? config.references : undefined;
  if (!Array.isArray(references)) return [];
  return references
    .filter((reference) => isRecord(reference))
    .map(({ path }) => normalize(join(dirname(project), String(path))))
    .map((path) => (path.endsWith(".json") ? path : join(path, "tsconfig.json")));
}

/** Follows the references of a project to every file that it reaches. */
function listReachedFiles(
  { projects, root }: CompiledRepository,
  start: string,
): readonly string[] {
  const reached = new Set([start]);
  const files: string[] = [];
  for (const name of reached) {
    const compiled = projects.find(({ project }) => project === name);
    if (compiled === undefined) continue;
    files.push(...compiled.files);
    for (const reference of readReferences(root, name)) reached.add(reference);
  }
  return files;
}

/**
 * Finds files that the compiler checks and the linter reads with loose settings. For each file, the
 * linter only looks at the `tsconfig.json` files in the folders above it, and at their references.
 */
export function findLooselyReadFiles(repository: CompiledRepository): readonly Problem[] {
  const { ours, projects } = repository;
  const names = projects.map(({ project }) => project).filter((name) => mainProject.test(name));
  const wellRead = new Set(
    names.flatMap((name) => {
      const folder = dirname(name) === "." ? "" : `${dirname(name)}/`;
      return listReachedFiles(repository, name).filter((file) => file.startsWith(folder));
    }),
  );
  const compiled = new Set(projects.flatMap(({ files }) => files));
  return [...compiled]
    .filter((file) => ours.has(file) && typeScript.test(file) && !wellRead.has(file))
    .map((file) => ({
      file,
      line: 1,
      message:
        "The linter reads this file with loose settings. Include it in a tsconfig.json in a folder above it, or add a reference there.",
      rule: "type-checked",
      weight: 1,
    }));
}
