import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { API } from "typescript/sync";

import { findTypeProblems } from "../check/find-type-problems.ts";
import { listProjects } from "../check/list-projects.ts";
import type { Repository } from "../check/repository.ts";
import { annotateFile } from "./annotate-file.ts";
import type { FileGaps } from "./find-gaps.ts";
import { findGaps } from "./find-gaps.ts";
import { readSources } from "./read-sources.ts";

type Change = { readonly after: string; readonly before: string; readonly file: string };

function planChanges(repository: Repository, found: readonly FileGaps[]): readonly Change[] {
  const { root } = repository;
  const byFile = new Map(found.map((gaps) => [gaps.file, gaps]));
  const api = new API({ cwd: root });
  try {
    const workspace = { projects: listProjects(repository), root };
    return readSources(api, workspace, [...byFile.keys()])
      .flatMap(({ checker, file, source }) => {
        const gaps = byFile.get(file);
        if (gaps === undefined) return [];
        return [{ after: annotateFile({ checker, gaps, source }), before: source.text, file }];
      })
      .filter(({ after, before }) => after !== before);
  } finally {
    api.close();
  }
}

function undo(root: string, changes: readonly Change[]): void {
  for (const { before, file } of changes) writeFileSync(join(root, file), before);
}

/** Finds the files with type errors. When a project can't be compiled, every change is undone. */
async function findBrokenFiles(
  repository: Repository,
  changes: readonly Change[],
): Promise<ReadonlySet<string>> {
  try {
    const problems = await findTypeProblems(repository);
    return new Set(problems.map(({ file }) => file));
  } catch (error) {
    undo(repository.root, changes);
    throw error;
  }
}

/** Puts back every changed file that does not compile, until the others do. */
async function undoBroken(repository: Repository, changes: readonly Change[]): Promise<void> {
  if (changes.length === 0) return;
  const broken = await findBrokenFiles(repository, changes);
  const undone = changes.filter(({ file }) => broken.has(file));
  if (undone.length === 0) return;
  undo(repository.root, undone);
  await undoBroken(
    repository,
    changes.filter(({ file }) => !broken.has(file)),
  );
}

/**
 * Writes the return types that the compiler already knows. A type is gone when the code runs, so
 * nothing changes for users. A type that is unclear or large is left to a person.
 */
export async function addReturnTypes(repository: Repository): Promise<void> {
  const gaps = await findGaps(repository);
  if (gaps.length === 0) return;
  const changes = planChanges(repository, gaps);
  for (const { after, file } of changes) writeFileSync(join(repository.root, file), after);
  await undoBroken(repository, changes);
}
