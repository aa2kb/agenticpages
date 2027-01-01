/**
 * Guard for this public repository. Fails when:
 *   1. a file looks like paid UI source (ReUI premium, React Bits Pro, Pikaicons): UI component folders, JSX/TSX or
 *      CSS files, or their registry and package names. The console in this repo (frontend/) is compiled output only;
 *      its source is private because those licences forbid publishing it.
 *   2. the compiled console (frontend/) has a source map or a sourceMappingURL comment.
 *   3. any file holds something that looks like a secret.
 * Usage: node scripts/check-no-paid-ui.ts [repo-dir]   (default: this repo). It needs no secrets and no install.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const root = resolve(process.argv[2] ?? new URL("..", import.meta.url).pathname);
/** This file names what it looks for. */
const self = "scripts/check-no-paid-ui.ts";

const uiSource = /\.(?:tsx|jsx|vue|svelte|css|scss)$/;
/** Thin docs page files: they import the docs views from the private landing repo. */
const docsPage = /^backend\/pages\/.*\.tsx$/s;
const uiFolder = /(?:^|\/)(?:components\/(?:blocks|ui|icons)|ui\/components)\//;
/** Registry and package names of the paid UI kits. */
const paidName =
  /@reactbits-pro\/|@reui\/|@ui-sdk\/|reui\.io\/r\/|registry\.reactbits|pikaicons|"registry"[^\S\n]*:[^\S\n]*"@(?:reui|reactbits)/i;
const secret = new RegExp(
  [
    "sk_(?:live|test)_[A-Za-z0-9]{10,}",
    "whsec_[A-Za-z0-9+/=]{10,}",
    "-----BEGIN [A-Z ]*PRIVATE KEY-----",
    "(?:^|[^A-Za-z0-9_])ap_[A-Za-z0-9_-]{20,}",
    String.raw`CLOUDFLARE_API_TOKEN[^\S\n]*[=:][^\S\n]*["']?[A-Za-z0-9_-]{30,}`,
  ].join("|"),
  "m",
);

/** Every file except Git's own and installed packages. */
function listFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((item) => {
    if (item.name === ".git" || item.name === "node_modules") return [];
    const path = join(folder, item.name);
    if (item.isDirectory()) return listFiles(path);
    return item.isFile() ? [relative(root, path)] : [];
  });
}

function checkPath(file: string): string[] {
  const problems: string[] = [];
  const isCompiled = file.startsWith("frontend/");
  if (!isCompiled && !docsPage.test(file) && uiSource.test(file)) {
    problems.push(
      "UI source file in the public repo (paid UI source must stay in the private console repo)",
    );
  }
  if (uiFolder.test(file)) problems.push("UI component folder in the public repo");
  if (isCompiled && file.endsWith(".map")) problems.push("source map in the compiled console");
  return problems;
}

/** Only text files count. A match is never printed. */
function checkText(file: string): string[] {
  const bytes = readFileSync(join(root, file));
  if (file === self || bytes.includes(0)) return [];
  const text = bytes.toString("latin1");
  const problems: string[] = [];
  const isCompiled = file.startsWith("frontend/");
  if (!isCompiled && !file.startsWith(".github/workflows/") && paidName.test(text)) {
    problems.push("mentions a paid UI registry or package");
  }
  if (isCompiled && text.includes("sourceMappingURL=")) {
    problems.push("sourceMappingURL in the compiled console");
  }
  if (secret.test(text)) problems.push("looks like it contains a secret");
  return problems;
}

const files = listFiles(root);
const problems = files.flatMap((file) =>
  [...checkPath(file), ...checkText(file)].map((problem) => `::error file=${file}::${problem}`),
);
if (problems.length > 0) {
  console.error([...problems, "public repo check failed"].join("\n"));
  process.exit(1);
}
console.log(`public repo check passed (${files.length} files)`);
