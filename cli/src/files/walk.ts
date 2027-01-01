import { readdir } from "node:fs/promises";
import { join, relative, sep } from "node:path";

import { readFileInfo } from "../read-file-info";
import { readTextFile } from "../read-text-file";
import { isHiddenEntry } from "./hidden";
import { compileIgnore } from "./ignore";

function compareNames(left: { name: string }, right: { name: string }): number {
  if (left.name === right.name) return 0;
  return left.name < right.name ? -1 : 1;
}
/** Folders that are never part of a site. */
const SKIPPED_DIRS: ReadonlySet<string> = new Set(["node_modules", ".git", "__MACOSX"]);

export type LocalFile = { path: string; abs: string; size: number };

/** Ignore rules in the published folder, in .gitignore syntax. */
export const IGNORE_FILE = ".agenticpagesignore";
export type WalkResult = {
  files: LocalFile[];
  skipped: number;
  ignored: string[];
  ignoreFile: boolean;
};

/**
 * Every uploadable file under `root`, with `/` separated paths relative to it. Symlinked folders are not followed.
 * Hidden entries, node_modules and .git are skipped; `.agenticpagesignore` rules leave out more (listed in `ignored`).
 */
export async function walk(root: string): Promise<WalkResult> {
  const files: LocalFile[] = [];
  const ignored: string[] = [];
  let skipped = 0;
  const rules = await readTextFile(join(root, IGNORE_FILE));
  const isIgnored = rules === null ? () => false : compileIgnore(rules);
  async function appendFile(abs: string, rel: string): Promise<void> {
    if (isHiddenEntry(rel)) {
      skipped++;
      return;
    }
    if (isIgnored(rel, false)) {
      ignored.push(rel);
      return;
    }
    const info = await readFileInfo(abs);
    if (!info?.isFile()) {
      skipped++;
      return;
    }
    files.push({ path: rel, abs, size: info.size });
  }
  const visit = async (dir: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true });
    entries.sort(compareNames);
    for (const entry of entries) {
      const abs = join(dir, entry.name);
      const rel = relative(root, abs).split(sep).join("/");
      if (entry.isDirectory()) {
        if (SKIPPED_DIRS.has(entry.name) || isHiddenEntry(`${rel}/x`)) {
          skipped++;
          continue;
        }
        if (isIgnored(rel, true)) {
          ignored.push(`${rel}/`);
          continue;
        }
        await visit(abs);
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        await appendFile(abs, rel);
      }
    }
  };
  await visit(root);
  return { files, skipped, ignored, ignoreFile: rules !== null };
}
