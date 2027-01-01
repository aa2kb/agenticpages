import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

import { findMissingPackages } from "./find-missing-packages.ts";
import type { Repository } from "./repository.ts";

const packageFile = /(?:^|\/)package\.json$/u;

/** The packages to install, by the folder to install them in. */
type Installs = ReadonlyMap<string, readonly string[]>;

/** Finds the folder to install in: the one that holds the lockfile, or else the package itself. */
function findInstallFolder(root: string, folder: string): string {
  let place = folder;
  while (!existsSync(join(root, place, "pnpm-lock.yaml"))) {
    if (place === ".") return folder;
    place = dirname(place);
  }
  return place;
}

function listInstalls(repository: Repository): Installs {
  const installs = new Map<string, readonly string[]>();
  for (const file of repository.files.filter((name) => packageFile.test(name))) {
    const missing = findMissingPackages(repository, dirname(file));
    if (missing.length > 0) {
      const folder = findInstallFolder(repository.root, dirname(file));
      const names = new Set([...(installs.get(folder) ?? []), ...missing]);
      installs.set(folder, [...names].toSorted());
    }
  }
  return installs;
}

/** Tells whether the installs in the folders above bring everything that a folder misses. */
function isSolvedAbove(installs: Installs, folder: string): boolean {
  const above = [...installs].filter(
    ([other]) => other !== folder && (other === "." || folder.startsWith(`${other}/`)),
  );
  const names = new Set(above.flatMap(([, missing]) => missing));
  return (installs.get(folder) ?? []).every((name) => names.has(name));
}

/**
 * Stops the check when code uses a package that is not installed. The linter would not know its
 * types, so it would miss problems, and the list of known problems would get shorter by mistake.
 */
export function requireInstalls(repository: Repository): void {
  const installs = listInstalls(repository);
  const lines = [...installs]
    .filter(([folder]) => !isSolvedAbove(installs, folder))
    .map(([folder, missing]) => `  ${folder} (missing: ${missing.join(", ")})`);
  if (lines.length === 0) return;
  throw new Error(
    `${repository.name}: not checked, because packages are not installed. Run pnpm install in each of these folders:\n${lines.join("\n")}`,
  );
}
