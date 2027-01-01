/**
 * Checks GitHub Actions workflows against the CI rules. For every job that runs on a runner (`runs-on`):
 * - Time limit: `timeout-minutes` is set and at most 5. GitHub's default is 6 hours, so a stuck job would burn
 *   minutes for hours. 5 is a hard maximum with no exceptions: a slower job is made faster (parallel jobs,
 *   caching, running only affected checks).
 * - Runner: every job, in public and private repos alike, runs on a GitHub-hosted runner (`ubuntu-latest` for
 *   Linux; `windows-*` and `macos-*` stay as they are). Any other label, such as `sengi-*` or `self-hosted`, fails.
 *   A label set by an expression (`${{ ... }}`) cannot be checked here and is allowed.
 * A job that calls a reusable workflow (`uses:`) cannot set either; the called workflow's own jobs do.
 *
 * Usage: node scripts/check-workflows.ts [workflow folder ...] (default .github/workflows).
 * The private deployment repository passes its release workflow directory explicitly.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const MAX_MINUTES = 5;

/** GitHub-hosted runner labels: `ubuntu-*`, `windows-*`, `macos-*`. */
export const GITHUB_HOSTED = /^(ubuntu|windows|macos)-[A-Za-z0-9.-]+$/;

export type JobProblem = { job: string; line: number; reason: string };

const indentOf = (line: string) => line.length - line.trimStart().length;
const isContent = (line: string) => line.trim() !== "" && !line.trimStart().startsWith("#");
const keyOf = (line: string) => /^\s*([A-Za-z0-9_-]+)\s*:/.exec(line)?.[1];
const valueOf = (line: string) =>
  line
    .replace(/^\s*[A-Za-z0-9_-]+\s*:\s*/, "")
    .replace(/\s+#.*$/, "")
    .trim()
    .replaceAll(/^["']|["']$/g, "");

/** Labels in a `runs-on` value that are not GitHub-hosted. An expression is allowed. */
export function nonGitHubLabels(runner: string): string[] {
  if (runner.includes("${{")) return [];
  return runner
    .replaceAll(/^\[|\]$/g, "")
    .split(",")
    .map((label) => label.trim().replaceAll(/^["']|["']$/g, ""))
    .filter((label) => label !== "" && !GITHUB_HOSTED.test(label));
}

/** Jobs in one workflow file that break the time limit or the runner rule. */
export function jobProblems(text: string): JobProblem[] {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => /^jobs\s*:/.test(line));
  if (start === -1) return [];

  const problems: JobProblem[] = [];
  let jobIndent = -1;
  let job: { name: string; line: number; keyIndent: number; keys: Map<string, string> } | undefined;
  const finish = () => {
    if (!job || !job.keys.has("runs-on")) return;
    const currentJob = job;
    const reportProblem = (reason: string) =>
      problems.push({ job: currentJob.name, line: currentJob.line, reason });
    const value = job.keys.get("timeout-minutes");
    if (value === undefined) reportProblem("has no timeout-minutes");
    else if (!/^\d+(\.\d+)?$/.test(value) || Number(value) <= 0 || Number(value) > MAX_MINUTES) {
      reportProblem(`sets timeout-minutes: ${value} (must be a number from 1 to ${MAX_MINUTES})`);
    }
    const runner = job.keys.get("runs-on") ?? "";
    const other = nonGitHubLabels(runner);
    if (runner === "" || other.length > 0) {
      reportProblem(
        `runs on ${other.join(", ") || "no runner"}, not a GitHub-hosted runner (use ubuntu-latest)`,
      );
    }
  };

  for (const [index, line] of lines.entries()) {
    if (index <= start) continue;
    if (!isContent(line)) continue;
    const indent = indentOf(line);
    if (indent === 0) break; // the next top-level key ends the jobs block
    if (jobIndent === -1) jobIndent = indent;
    if (indent === jobIndent) {
      finish();
      job = { name: keyOf(line) ?? line.trim(), line: index + 1, keyIndent: -1, keys: new Map() };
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

/** Check runner and timeout settings in each workflow folder. */
export function checkFolders(folders: string[]): { files: number; problems: string[] } {
  const problems: string[] = [];
  let files = 0;
  for (const folder of folders) {
    if (!existsSync(folder)) continue;
    for (const name of readdirSync(folder)
      .filter((file) => /\.ya?ml$/.test(file))
      .sort()) {
      files++;
      const path = join(folder, name);
      for (const problem of jobProblems(readFileSync(path, "utf8"))) {
        problems.push(`${path}:${problem.line} job "${problem.job}" ${problem.reason}`);
      }
    }
  }
  return { files, problems };
}

/** Read the workflow folders selected on the command line. */
export function parseArgs(args: string[]): string[] {
  return args.length > 0 ? args : [".github/workflows"];
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { files, problems } = checkFolders(parseArgs(process.argv.slice(2)));
  if (process.argv.length === 2 && files) {
    problems.push("This repository must have no workflow files.");
  }
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    console.error("See the rules at the top of scripts/check-workflows.ts.");
    process.exit(1);
  }
  console.log(
    `check-workflows: ${files} workflow files, every runner job sets timeout-minutes of at most ${MAX_MINUTES} and runs on a GitHub-hosted runner`,
  );
}
