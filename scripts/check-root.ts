/**
 * Fails when the repo root holds anything the standard layout does not list (Solutions Architect template,
 * "Repo layout"). Reads the tracked files, so local caches and build output never count.
 * Run by CI (`node scripts/check-root.ts`). To allow a file a tool really needs at the root, add it to ALLOWED_EXCEPTIONS
 * and write the reason in the private main repo's docs/decisions/.
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const ALLOWED = [
  // Folders
  ".github",
  "backend",
  "cli",
  "docs",
  "frontend",
  "scripts",
  // Files
  "LICENSE",
  "README.md",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "tsconfig.base.json",
  "tsconfig.json",
  ".gitignore",
  ".git-blame-ignore-revs",
  ".gitattributes",
  // Hidden tool config files may stay at the root.
  ".gitleaks.toml",
  ".gitleaksignore",
  ".oxlintrc.json",
];

/** Root items a tool needs where they are, each with the reason (none yet). */
export const ALLOWED_EXCEPTIONS: Readonly<Record<string, string>> = {};

/** Collect the top-level entries in the repository file list. */
export function rootItems(files: string[]): string[] {
  return [...new Set(files.map((file) => file.replace(/\/.*/, "")))].sort();
}

/** List root entries that the repository layout does not allow. */
export function unexpected(files: string[]): string[] {
  const allowed = new Set([...ALLOWED, ...Object.keys(ALLOWED_EXCEPTIONS)]);
  return rootItems(files).filter((item) => !allowed.has(item));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  // Run from the repo folder: the script lives in a sub folder, so ask git for the top level.
  const files = execFileSync("git", ["ls-files", "-z"], {
    encoding: "utf8",
    cwd: new URL("..", import.meta.url),
  })
    .split("\0")
    .filter(Boolean);
  const extra = unexpected(files);
  if (extra.length > 0) {
    console.error(`check-root: not allowed at the repo root: ${extra.join(", ")}`);
    console.error(
      "Move it into backend/, cli/, docs/, scripts/ or .github/, or set the tool's path option (see scripts/check-root.ts).",
    );
    process.exit(1);
  }
  console.log(`check-root: ${rootItems(files).length} root items, all allowed`);
}
