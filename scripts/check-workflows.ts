/**
 * Checks GitHub Actions workflows against the CI rules. For every job that runs on a runner (`runs-on`):
 * - Time limit: `timeout-minutes` is set and at most 5. GitHub's default is 6 hours, so a stuck job would burn
 *   minutes for hours. 5 is a hard maximum with no exceptions: a slower job is made faster (parallel jobs,
 *   caching, running only affected checks).
 * - Runner: in a private repo, Linux jobs run on Sengi (`sengi-premium-2-ubuntu-2404`, or `-4-` when a job needs
 *   it to finish in 5 minutes), never on GitHub-hosted `ubuntu-*`. Public repos stay on GitHub-hosted `ubuntu-latest`.
 * A job that calls a reusable workflow (`uses:`) cannot set either; the called workflow's own jobs do.
 *
 * Usage: node scripts/check-workflows.ts [--public | --private] [workflow folder ...]
 * Each folder takes the visibility of the last flag before it (default --public; default folder .github/workflows).
 * The private main repo runs it on its own and the console repo's folders (--private) and on this repo's (--public).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const MAX_MINUTES = 5;

export type Visibility = "public" | "private";
export type JobProblem = { job: string; line: number; reason: string };

const indentOf = (line: string) => line.length - line.trimStart().length;
const isContent = (line: string) => line.trim() !== "" && !line.trimStart().startsWith("#");
const keyOf = (line: string) => /^\s*([A-Za-z0-9_-]+)\s*:/.exec(line)?.[1];
const valueOf = (line: string) =>
  line
    .replace(/^\s*[A-Za-z0-9_-]+\s*:\s*/, "")
    .replace(/\s+#.*$/, "")
    .trim()
    .replace(/^["']|["']$/g, "");

/** Jobs in one workflow file that break the time limit or, in a private repo, the runner rule. */
export function jobProblems(text: string, visibility: Visibility = "public"): JobProblem[] {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => /^jobs\s*:/.test(line));
  if (start === -1) return [];

  const problems: JobProblem[] = [];
  let jobIndent = -1;
  let job: { name: string; line: number; keyIndent: number; keys: Map<string, string> } | undefined;
  const finish = () => {
    if (!job || !job.keys.has("runs-on")) return;
    const add = (reason: string) => problems.push({ job: job!.name, line: job!.line, reason });
    const value = job.keys.get("timeout-minutes");
    if (value === undefined) add("has no timeout-minutes");
    else if (!/^\d+(\.\d+)?$/.test(value) || Number(value) <= 0 || Number(value) > MAX_MINUTES) {
      add(`sets timeout-minutes: ${value} (must be a number from 1 to ${MAX_MINUTES})`);
    }
    const runner = job.keys.get("runs-on") ?? "";
    if (visibility === "private" && /(^|[\s[,'"])ubuntu-/.test(runner)) {
      add(`runs on GitHub-hosted ${runner} in a private repo (use sengi-premium-2-ubuntu-2404)`);
    }
  };

  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!isContent(line)) continue;
    const indent = indentOf(line);
    if (indent === 0) break; // the next top-level key ends the jobs block
    if (jobIndent === -1) jobIndent = indent;
    if (indent === jobIndent) {
      finish();
      job = { name: keyOf(line) ?? line.trim(), line: i + 1, keyIndent: -1, keys: new Map() };
      continue;
    }
    if (!job || indent < jobIndent) continue;
    if (job.keyIndent === -1) job.keyIndent = indent;
    if (indent === job.keyIndent) {
      const key = keyOf(line);
      if (key) job.keys.set(key, valueOf(line));
    }
  }
  finish();
  return problems;
}

export function checkFolders(folders: { path: string; visibility: Visibility }[]): { files: number; problems: string[] } {
  const problems: string[] = [];
  let files = 0;
  for (const folder of folders) {
    for (const name of readdirSync(folder.path).filter((file) => /\.ya?ml$/.test(file)).sort()) {
      files++;
      const path = join(folder.path, name);
      for (const problem of jobProblems(readFileSync(path, "utf8"), folder.visibility)) {
        problems.push(`${path}:${problem.line} job "${problem.job}" ${problem.reason}`);
      }
    }
  }
  return { files, problems };
}

export function parseArgs(args: string[]): { path: string; visibility: Visibility }[] {
  const folders: { path: string; visibility: Visibility }[] = [];
  let visibility: Visibility = "public";
  for (const arg of args) {
    if (arg === "--public" || arg === "--private") visibility = arg === "--public" ? "public" : "private";
    else folders.push({ path: arg, visibility });
  }
  return folders.length > 0 ? folders : [{ path: ".github/workflows", visibility }];
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { files, problems } = checkFolders(parseArgs(process.argv.slice(2)));
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    console.error("See the rules at the top of scripts/check-workflows.ts.");
    process.exit(1);
  }
  console.log(`check-workflows: ${files} workflow files, every runner job sets timeout-minutes of at most ${MAX_MINUTES} and the right runner`);
}
