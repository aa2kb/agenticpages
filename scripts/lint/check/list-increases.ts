import type { ProblemCounts } from "./known-problems.ts";

/** A rule that a file breaks more often than allowed. */
export type Increase = {
  readonly allowed: number;
  readonly file: string;
  readonly found: number;
  readonly name: string;
};

/** Lists every file and rule with a higher count than in the allowed counts. */
export function listIncreases(found: ProblemCounts, allowed: ProblemCounts): readonly Increase[] {
  return Object.entries(found).flatMap(([file, counts]) =>
    Object.entries(counts)
      .map(([name, count]) => ({ allowed: allowed[file]?.[name] ?? 0, file, found: count, name }))
      .filter((increase) => increase.found > increase.allowed),
  );
}
