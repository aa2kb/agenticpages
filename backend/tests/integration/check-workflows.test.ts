import { describe, expect, it } from "vitest";

import { jobProblems, nonGitHubLabels, parseArgs } from "../../../scripts/check-workflows";

const workflow = (job: string): string => `name: CI\non: push\njobs:\n${job}`;

describe("check-workflows", () => {
  it("accepts GitHub-hosted runners with a 5 minute limit", () => {
    for (const runner of [
      "ubuntu-latest",
      "ubuntu-24.04",
      "windows-latest",
      "macos-15",
      "[ubuntu-latest]",
      `\${{ matrix.os }}`,
    ]) {
      expect(
        jobProblems(
          workflow(`  build:\n    runs-on: ${runner}\n    timeout-minutes: 5\n    steps: []\n`),
        ),
      ).toEqual([]);
    }
  });

  it("fails Sengi, self-hosted and other non-GitHub labels", () => {
    for (const runner of [
      "sengi-premium-2-ubuntu-2404",
      "sengi-premium-4-ubuntu-2404",
      "self-hosted",
      "[self-hosted, linux]",
    ]) {
      const problems = jobProblems(
        workflow(`  build:\n    runs-on: ${runner}\n    timeout-minutes: 5\n`),
      );
      expect(problems).toHaveLength(1);
      expect(problems[0]?.reason).toContain("not a GitHub-hosted runner");
    }
    expect(nonGitHubLabels("[self-hosted, ubuntu-latest]")).toEqual(["self-hosted"]);
  });

  it("fails a missing or too long time limit", () => {
    expect(jobProblems(workflow("  build:\n    runs-on: ubuntu-latest\n"))[0]?.reason).toBe(
      "has no timeout-minutes",
    );
    expect(
      jobProblems(workflow("  build:\n    runs-on: ubuntu-latest\n    timeout-minutes: 6\n"))[0]
        ?.reason,
    ).toContain("timeout-minutes: 6");
  });

  it("skips jobs that call a reusable workflow", () => {
    expect(jobProblems(workflow("  verify:\n    uses: ./.github/workflows/ci.yml\n"))).toEqual([]);
  });

  it("treats every folder the same, defaulting to .github/workflows", () => {
    expect(parseArgs([])).toEqual([".github/workflows"]);
    expect(parseArgs(["a", "b"])).toEqual(["a", "b"]);
  });
});
