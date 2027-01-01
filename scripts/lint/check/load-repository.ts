import { existsSync, realpathSync } from "node:fs";
import { basename, join, matchesGlob } from "node:path";

import { isRecord } from "./is-record.ts";
import { readJsonFile } from "./read-json-file.ts";
import type { Repository } from "./repository.ts";
import { runCommand } from "./run-command.ts";

const listFiles: readonly string[] = [
  "ls-files",
  "--cached",
  "--others",
  "--exclude-standard",
  "-z",
];

function readIgnorePatterns(root: string): readonly string[] {
  const config = readJsonFile(join(root, ".oxlintrc.json"));
  if (!isRecord(config)) throw new Error(`${root} has no .oxlintrc.json`);
  const patterns: readonly unknown[] = Array.isArray(config.ignorePatterns)
    ? config.ignorePatterns
    : [];
  return patterns.map(String);
}

/** Loads a repository and lists the files that the checks cover. */
export async function loadRepository(folder: string): Promise<Repository> {
  const root = realpathSync(folder);
  const ignored = readIgnorePatterns(root);
  const { errors, exitCode, output } = await runCommand({
    args: listFiles,
    folder: root,
    program: "git",
  });
  if (exitCode !== 0) throw new Error(errors);
  const everything = output
    .split("\0")
    .filter((file) => file !== "" && existsSync(join(root, file)));
  const isSkipped = (file: string): boolean =>
    ignored.some((pattern) => matchesGlob(file, pattern));
  return {
    files: everything.filter((file) => !isSkipped(file)),
    ignored,
    name: basename(root),
    root,
    skipped: everything.filter((file) => isSkipped(file)),
  };
}
