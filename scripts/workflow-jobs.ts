import { nonGitHubLabels } from "./runner-labels.ts";

export const MAX_MINUTES = 5;
export type JobProblem = { job: string; line: number; reason: string };

const indentOf = (line: string): number => line.length - line.trimStart().length;
const isContent = (line: string): boolean =>
  line.trim() !== "" && !line.trimStart().startsWith("#");
const keyOf = (line: string): string | undefined => /^\s*([A-Za-z0-9_-]+)\s*:/.exec(line)?.[1];
const valueOf = (line: string): string =>
  line
    .replace(/^\s*[A-Za-z0-9_-]+\s*:\s*/, "")
    .replace(/\s+#.*$/, "")
    .trim()
    .replaceAll(/^["']|["']$/g, "");
type Job = { name: string; line: number; keyIndent: number; keys: Map<string, string> };
function invalidTimeout(value: string): boolean {
  return !/^\d+(\.\d+)?$/.test(value) || Number(value) <= 0 || Number(value) > MAX_MINUTES;
}
function checkJob(job: Job | undefined, problems: JobProblem[]): void {
  if (!job?.keys.has("runs-on")) return;
  const currentJob = job;
  const reportProblem = (reason: string): number =>
    problems.push({ job: currentJob.name, line: currentJob.line, reason });
  const value = job.keys.get("timeout-minutes");
  if (value === undefined) reportProblem("has no timeout-minutes");
  else if (invalidTimeout(value)) {
    reportProblem(`sets timeout-minutes: ${value} (must be a number from 1 to ${MAX_MINUTES})`);
  }
  const runner = job.keys.get("runs-on") ?? "";
  const other = nonGitHubLabels(runner);
  if (runner === "" || other.length > 0) {
    reportProblem(
      `runs on ${other.join(", ") || "no runner"}, not a GitHub-hosted runner (use ubuntu-latest)`,
    );
  }
}
function recordKey(job: Job, line: string, indent: number): void {
  if (job.keyIndent === -1) job.keyIndent = indent;
  if (indent === job.keyIndent) {
    const key = keyOf(line);
    if (key) job.keys.set(key, valueOf(line));
  }
}
/** Jobs in one workflow file that break the time limit or the runner rule. */
export function jobProblems(text: string): JobProblem[] {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => /^jobs\s*:/.test(line));
  if (start === -1) return [];

  const problems: JobProblem[] = [];
  let jobIndent = -1;
  let job: Job | undefined;
  for (const [index, line] of lines.slice(start + 1).entries()) {
    if (!isContent(line)) continue;
    const indent = indentOf(line);
    if (indent === 0) break; // the next top-level key ends the jobs block
    if (jobIndent === -1) jobIndent = indent;
    if (indent === jobIndent) {
      checkJob(job, problems);
      job = {
        name: keyOf(line) ?? line.trim(),
        line: start + index + 2,
        keyIndent: -1,
        keys: new Map(),
      };
      continue;
    }
    if (!job) continue;
    if (indent > jobIndent) recordKey(job, line, indent);
  }
  checkJob(job, problems);
  return problems;
}
