/** GitHub-hosted runner labels: `ubuntu-*`, `windows-*`, `macos-*`. */
export const GITHUB_HOSTED = /^(ubuntu|windows|macos)-[A-Za-z0-9.-]+$/;
/** Labels in a `runs-on` value that are not GitHub-hosted. An expression is allowed. */
export function nonGitHubLabels(runner: string): string[] {
  if (runner.includes("${{")) return [];
  return runner
    .replaceAll(/^\[|\]$/g, "")
    .split(",")
    .map((label) => label.trim().replaceAll(/^["']|["']$/g, ""))
    .filter((label) => label !== "" && !GITHUB_HOSTED.test(label));
}
