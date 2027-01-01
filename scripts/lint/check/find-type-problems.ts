import type { CompiledProject } from "./compile-project.ts";
import { compileProject } from "./compile-project.ts";
import { findLooselyReadFiles } from "./find-loosely-read-files.ts";
import { listProjects } from "./list-projects.ts";
import type { Problem } from "./problem.ts";
import type { Repository } from "./repository.ts";

const typeScript = /\.[cm]?tsx?$/u;

function listTypeErrors(
  projects: readonly CompiledProject[],
  ours: ReadonlySet<string>,
): readonly Problem[] {
  const errors = projects.flatMap((project) => project.errors).filter(({ file }) => ours.has(file));
  const unique = new Map(
    errors.map((error) => [`${error.file}:${error.line}:${error.message}`, error]),
  );
  return [...unique.values()];
}

function listUncheckedFiles(
  projects: readonly CompiledProject[],
  ours: ReadonlySet<string>,
): readonly Problem[] {
  const compiled = new Set(projects.flatMap((project) => project.files));
  return [...ours]
    .filter((file) => typeScript.test(file) && !compiled.has(file))
    .map((file) => ({
      file,
      line: 1,
      message: "No tsconfig includes this file, so the compiler never checks it.",
      rule: "type-checked",
      weight: 1,
    }));
}

/** Compiles every TypeScript project of a repository, and finds files that no project includes. */
export async function findTypeProblems(repository: Repository): Promise<readonly Problem[]> {
  const { files, root } = repository;
  const projects = await Promise.all(
    listProjects(repository).map(async (file) => compileProject(root, file)),
  );
  const ours = new Set(files);
  return [
    ...listTypeErrors(projects, ours),
    ...listUncheckedFiles(projects, ours),
    ...findLooselyReadFiles({ ours, projects, root }),
  ];
}
