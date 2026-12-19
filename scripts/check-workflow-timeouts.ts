/**
 * Fails when a GitHub Actions job that runs on a runner (`runs-on`) has no `timeout-minutes`, or one above 5.
 * GitHub's default is 6 hours, so a stuck job would burn minutes for hours. 5 is a hard maximum with no
 * exceptions: a job that needs longer is made faster (parallel jobs, caching, running only affected checks).
 * A job that calls a reusable workflow (`uses:`) cannot set it; the called workflow's own jobs do.
 *
 * Usage: node scripts/check-workflow-timeouts.ts [workflow folder ...]   (default: .github/workflows)
 * The private main repo runs it on its own, the console repo's and this repo's workflow folders.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const MAX_MINUTES = 5;

export type JobProblem = { job: string; line: number; reason: string };

const indentOf = (line: string) => line.length - line.trimStart().length;
const isContent = (line: string) => line.trim() !== "" && !line.trimStart().startsWith("#");
const keyOf = (line: string) => /^\s*([A-Za-z0-9_-]+)\s*:/.exec(line)?.[1];
const valueOf = (line: string) => line.replace(/^\s*[A-Za-z0-9_-]+\s*:\s*/, "").replace(/\s+#.*$/, "").trim();

/** Jobs in one workflow file that use a runner but set no timeout-minutes, or one above MAX_MINUTES. */
export function jobProblems(text: string): JobProblem[] {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => /^jobs\s*:/.test(line));
  if (start === -1) return [];

  const problems: JobProblem[] = [];
  let jobIndent = -1;
  let job: { name: string; line: number; keyIndent: number; keys: Map<string, string> } | undefined;
  const finish = () => {
    if (!job || !job.keys.has("runs-on")) return;
    const value = job.keys.get("timeout-minutes");
    if (value === undefined) {
      problems.push({ job: job.name, line: job.line, reason: "has no timeout-minutes" });
    } else if (!/^\d+(\.\d+)?$/.test(value) || Number(value) <= 0 || Number(value) > MAX_MINUTES) {
      problems.push({ job: job.name, line: job.line, reason: `sets timeout-minutes: ${value} (must be a number from 1 to ${MAX_MINUTES})` });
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

export function checkFolders(folders: string[]): { files: number; problems: string[] } {
  const problems: string[] = [];
  let files = 0;
  for (const folder of folders) {
    for (const name of readdirSync(folder).filter((file) => /\.ya?ml$/.test(file)).sort()) {
      files++;
      const path = join(folder, name);
      for (const problem of jobProblems(readFileSync(path, "utf8"))) {
        problems.push(`${path}:${problem.line} job "${problem.job}" ${problem.reason}`);
      }
    }
  }
  return { files, problems };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const folders = process.argv.slice(2);
  const { files, problems } = checkFolders(folders.length > 0 ? folders : [".github/workflows"]);
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    console.error(`Set \`timeout-minutes: ${MAX_MINUTES}\` on each job; a slower job must be made faster (see scripts/check-workflow-timeouts.ts).`);
    process.exit(1);
  }
  console.log(`check-workflow-timeouts: ${files} workflow files, every runner job sets timeout-minutes of at most ${MAX_MINUTES}`);
}
