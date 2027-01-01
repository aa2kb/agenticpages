import type { Problem } from "./problem.ts";

/** Names a problem in the list: the rule, and the function when a limit was broken. */
export function nameProblem({ rule, subject }: Problem): string {
  return subject === undefined ? rule : `${rule} ${subject}`;
}
