import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { isRecord } from "./is-record.ts";
import { readJsonFile } from "./read-json-file.ts";
import type { Repository } from "./repository.ts";

const script = /\.[cm]?[jt]sx?$/u;
const importedName =
  /\b(?:from|import|require)\s*\(?\s*["'](?<name>(?:@[^/"']+\/)?[^./"'][^/"']*)/gu;

/** Lists what must be installed. An optional package may be missing on this computer. */
function listDependencies(path: string): readonly string[] {
  const file = readJsonFile(path);
  if (!isRecord(file)) return [];
  return [file.dependencies, file.devDependencies].flatMap((names) =>
    isRecord(names) ? Object.keys(names) : [],
  );
}

/** Looks where Node looks: in the folder itself, and in every folder above it. */
function isInstalled(name: string, folder: string): boolean {
  if (existsSync(join(folder, "node_modules", name))) return true;
  const parent = dirname(folder);
  return parent !== folder && isInstalled(name, parent);
}

function listImports(path: string): readonly string[] {
  const code = readFileSync(path, "utf8");
  return [...code.matchAll(importedName)].map(({ groups }) => groups?.name ?? "");
}

/** The types of a package count as used when the package is, and the types of Node always. */
function isUsed(dependency: string, imports: ReadonlySet<string>): boolean {
  if (dependency === "@types/node") return true;
  const name = dependency.replace(/^@types\/(?:(?<scope>.+)__)?/u, (_all, scope?: string) =>
    scope === undefined ? "" : `@${scope}/`,
  );
  return imports.has(name);
}

/** Lists the packages that the code in a folder uses and that are not installed. */
export function findMissingPackages(repository: Repository, folder: string): readonly string[] {
  const { files, root } = repository;
  const place = join(root, folder);
  const absent = listDependencies(join(place, "package.json")).filter(
    (name) => !isInstalled(name, place),
  );
  if (absent.length === 0) return [];
  const code = files.filter(
    (file) => script.test(file) && (folder === "." || file.startsWith(`${folder}/`)),
  );
  if (code.length === 0) return [];
  const imports = new Set(code.flatMap((file) => listImports(join(root, file))));
  return absent.filter((name) => isUsed(name, imports));
}
