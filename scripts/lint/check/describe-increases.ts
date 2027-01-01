import type { Increase } from "./list-increases.ts";
import { nameProblem } from "./name-problem.ts";
import type { Problem } from "./problem.ts";

const mostLines = 60;

function describeIncrease(increase: Increase, problems: readonly Problem[]): readonly string[] {
  const { allowed, file, found, name } = increase;
  const places = problems.filter((one) => one.file === file && nameProblem(one) === name);
  const known = allowed === 0 ? "" : ` (${found} now, ${allowed} on the list)`;
  return places.map(({ line, message }) => `  ${file}:${line}  ${name}${known}  ${message}`);
}

/** Describes new problems with the place and rule of each one. */
export function describeIncreases(
  increases: readonly Increase[],
  problems: readonly Problem[],
): string {
  const lines = increases.flatMap((increase) => describeIncrease(increase, problems));
  const rest = lines.length - mostLines;
  return [...lines.slice(0, mostLines), ...(rest > 0 ? [`  … and ${rest} more`] : [])].join("\n");
}
