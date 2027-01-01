import { join } from "node:path";

import type { SourceFile } from "typescript/ast";
import type { API, Checker } from "typescript/sync";

/** A source file with the compiler settings of the first project that includes it. */
export type TypedSource = {
  readonly checker: Checker;
  readonly file: string;
  readonly source: SourceFile;
};

type Workspace = { readonly projects: readonly string[]; readonly root: string };

/** Opens the files with the compiler, each one in the first project that includes it. */
export function readSources(
  api: API,
  { projects, root }: Workspace,
  files: readonly string[],
): readonly TypedSource[] {
  const snapshot = api.createSnapshot({ openProjects: projects.map((file) => join(root, file)) });
  const missing = new Set(files);
  return snapshot.getProjects().flatMap(({ checker, program }) => {
    const names = new Set<string>(program.getSourceFileNames());
    return [...missing]
      .filter((file) => names.has(join(root, file)) && missing.delete(file))
      .flatMap((file) => {
        const source = program.getSourceFile(join(root, file));
        return source === undefined ? [] : [{ checker, file, source }];
      });
  });
}
