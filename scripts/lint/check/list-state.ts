import type { KnownProblems } from "./known-problems.ts";

/** Everything needed to compare a repository with its list of known problems. */
export type ListState = {
  /** The list in the last commit. */
  readonly committed: KnownProblems | undefined;
  /** What the checks found just now. */
  readonly found: KnownProblems;
  /** The list on disk. */
  readonly saved: KnownProblems;
};
