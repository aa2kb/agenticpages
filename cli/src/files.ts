import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir } from "node:fs/promises";
import { join, relative, sep } from "node:path";

import { readFileInfo } from "./read-file-info";
import { readTextFile } from "./read-text-file";

export const MAX_FILES_PER_REQUEST = 100;
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_REQUEST_BYTES = 64 * 1024 * 1024;
export const MAX_FILES_PER_VERSION = 5000;

/** Same rule as the server's `isHiddenEntry`: dot entries (except `.well-known`) and macOS zip leftovers. */
export function isHiddenEntry(path: string): boolean {
  return (
    path.startsWith("__MACOSX/") ||
    path.split("/").some((s) => s.startsWith(".") && s !== ".well-known")
  );
}

/** Folders that are never part of a site. */
const SKIPPED_DIRS: ReadonlySet<string> = new Set(["node_modules", ".git", "__MACOSX"]);

export type LocalFile = { path: string; abs: string; size: number };

/** Ignore rules in the published folder, in .gitignore syntax. */
export const IGNORE_FILE = ".agenticpagesignore";

/** One pattern as a regex over `/` separated paths, the way .gitignore reads it. */
function patternRegex(pattern: string): RegExp {
  const anchored = pattern.includes("/");
  const body = pattern.replace(/^\//, "");
  let re = "";
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (c === "*" && body[i + 1] === "*") {
      const slashAfter = body[i + 2] === "/";
      re += slashAfter ? "(?:.*/)?" : ".*";
      i += slashAfter ? 2 : 1;
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else if (c === "[") {
      const end = body.indexOf("]", i + 2);
      if (end === -1) re += String.raw`\[`;
      else {
        re += `[${body
          .slice(i + 1, end)
          .replace(/^!/, "^")
          .replaceAll("\\", String.raw`\\`)}]`;
        i = end;
      }
    } else if (c === "\\" && i + 1 < body.length) {
      re += body[++i]!.replaceAll(/[.*+?^${}()|[\]\\/]/g, String.raw`\$&`);
    } else re += c.replaceAll(/[.*+?^${}()|[\]\\/]/g, String.raw`\$&`);
  }
  return new RegExp(anchored ? `^${re}$` : `(?:^|/)${re}$`);
}

/**
 * Compiles .gitignore-style rules: `#` comments, `!` to re-include, a trailing `/` for folders only,
 * a leading or inner `/` to anchor at the folder root, and `*`, `**`, `?` and `[...]`. The last matching rule wins.
 */
export function compileIgnore(text: string): (path: string, isDir: boolean) => boolean {
  const rules = text
    .split(/\r?\n/)
    .map((line) => line.replace(/(?<!\\)\s+$/, ""))
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => {
      const negate = line.startsWith("!");
      let p = negate ? line.slice(1) : line.replace(/^\\([#!])/, "$1");
      const dirOnly = p.endsWith("/");
      if (dirOnly) p = p.slice(0, -1);
      return { negate, dirOnly, re: patternRegex(p) };
    })
    .filter((r) => r.re.source !== "(?:^|/)$");
  return (path, isDir) => {
    let ignored = false;
    for (const r of rules) if ((!r.dirOnly || isDir) && r.re.test(path)) ignored = !r.negate;
    return ignored;
  };
}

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
  const visit = async (dir: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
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
        if (isHiddenEntry(rel)) {
          skipped++;
          continue;
        }
        if (isIgnored(rel, false)) {
          ignored.push(rel);
          continue;
        }
        const info = await readFileInfo(abs);
        if (!info || !info.isFile()) {
          skipped++;
          continue;
        }
        files.push({ path: rel, abs, size: info.size });
      }
    }
  };
  await visit(root);
  return { files, skipped, ignored, ignoreFile: rules !== null };
}

export function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")));
  });
}

/** Runs `fn` over `items` with at most `limit` in flight. Stops at the first failure. */
export async function pool<T>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let next = 0;
  let failed: unknown = null;
  const worker = async () => {
    while (failed === null) {
      const i = next++;
      if (i >= items.length) return;
      try {
        await fn(items[i]!, i);
      } catch (error) {
        failed = error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (failed !== null) throw failed;
}

/** Same default page choice as the server: index.html, first html, first pdf, first ppt(x). */
export function detectDefaultPage(paths: string[]): string | null {
  const sorted = [...paths].sort();
  const lower = (p: string) => p.toLowerCase();
  const rootIndex = sorted.find((p) => lower(p) === "index.html");
  if (rootIndex) return rootIndex;
  const html = sorted.find((p) => /\.html?$/.test(lower(p)));
  if (html) return html;
  const pdf = sorted.find((p) => lower(p).endsWith(".pdf"));
  if (pdf) return pdf;
  return sorted.find((p) => /\.pptx?$/.test(lower(p))) ?? null;
}
