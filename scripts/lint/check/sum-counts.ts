import type { ProblemCounts } from "./known-problems.ts";

/** Adds up all counts in a list. */
export function sumCounts(counts: ProblemCounts): number {
  return Object.values(counts)
    .flatMap((perRule) => Object.values(perRule))
    .reduce((total, count) => total + count, 0);
}
