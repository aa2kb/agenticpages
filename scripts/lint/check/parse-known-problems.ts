import { isRecord } from "./is-record.ts";
import type { KnownProblems } from "./known-problems.ts";

function parseCounts(counts: unknown): Readonly<Record<string, number>> {
  const entries = isRecord(counts) ? Object.entries(counts) : [];
  return Object.fromEntries(entries.map(([name, count]) => [name, Number(count)]));
}

/** Checks the shape of a known-problems list read from JSON. */
export function parseKnownProblems(value: unknown): KnownProblems | undefined {
  if (!isRecord(value) || !isRecord(value.problems)) return undefined;
  const files = Object.entries(value.problems);
  return {
    problems: Object.fromEntries(files.map(([file, counts]) => [file, parseCounts(counts)])),
    rules: String(value.rules),
  };
}
