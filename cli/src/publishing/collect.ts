import { basename, dirname, resolve } from "node:path";

import {
  IGNORE_FILE,
  MAX_FILES_PER_VERSION,
  MAX_FILE_BYTES,
  detectDefaultPage,
  pool,
  sha256File,
  walk,
} from "../files";
import type { LocalFile } from "../files";
import { readExistingFile } from "../read-existing-file";
import { CliError, UsageError } from "../types";
import type { Ctx } from "../types";

export type Hashed = LocalFile & { sha256: string };
export type Collected = {
  root: string;
  files: Hashed[];
  skipped: number;
  ignored: string[];
  defaultPage: string | null;
};
function checkFiles(ctx: Ctx, found: Awaited<ReturnType<typeof walk>>): void {
  if (found.ignoreFile) {
    ctx.out.info(
      `Using ${IGNORE_FILE}: ${found.ignored.length} entr${found.ignored.length === 1 ? "y" : "ies"} left out.`,
    );
  }
  if (found.files.length === 0) {
    throw new CliError(`There are no files to publish in ${ctx.arg("dir")}`, {
      code: "no_files",
      hint: `Hidden files, node_modules, .git and entries in ${IGNORE_FILE} are skipped.`,
    });
  }
  if (found.files.length > MAX_FILES_PER_VERSION) {
    throw new CliError(
      `A version holds up to ${MAX_FILES_PER_VERSION} files; ${ctx.arg("dir")} has ${found.files.length}`,
      {
        code: "too_many_files",
        status: 413,
        exit: 1,
        hint: `Leave files out with ${IGNORE_FILE}.`,
      },
    );
  }
  const tooBig = found.files.filter((f) => f.size > MAX_FILE_BYTES);
  if (tooBig.length > 0) {
    throw new CliError(
      `Files over ${MAX_FILE_BYTES / 1024 / 1024} MB can't be hosted: ${tooBig
        .slice(0, 3)
        .map((f) => f.path)
        .join(", ")}`,
      { code: "file_too_large", status: 413, exit: 1, hint: `Leave them out with ${IGNORE_FILE}.` },
    );
  }
}
/** Walks, checks limits and hashes the folder. Nothing leaves the machine. */
export async function collect(ctx: Ctx): Promise<Collected> {
  const target = resolve(ctx.io.cwd, ctx.arg("dir"));
  const info = await readExistingFile(target, ctx.arg("dir"));
  const root = info.isDirectory() ? target : dirname(target);
  const found = info.isDirectory()
    ? await walk(root)
    : {
        files: [{ path: basename(target), abs: target, size: info.size }],
        skipped: 0,
        ignored: [],
        ignoreFile: false,
      };
  checkFiles(ctx, found);
  const paths = found.files.map((file) => file.path);
  const wanted = ctx.str("default-page");
  if (wanted !== undefined && !paths.includes(wanted)) {
    throw new UsageError(`--default-page ${wanted} is not one of the files being published`);
  }

  ctx.out.info(`Hashing ${found.files.length} file${found.files.length === 1 ? "" : "s"} ...`);
  const files: Hashed[] = Array.from({ length: found.files.length });
  let done = 0;
  await pool(found.files, 8, async (file, i) => {
    files[i] = { ...file, sha256: await sha256File(file.abs) };
    ctx.out.progress(`Hashing ${++done}/${found.files.length} files`);
  });
  ctx.out.progressDone();
  return {
    root,
    files,
    skipped: found.skipped,
    ignored: found.ignored,
    defaultPage: wanted ?? detectDefaultPage(paths),
  };
}
