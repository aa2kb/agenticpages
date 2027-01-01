import { findHints } from "./find-hints.ts";
import { loadRepository } from "./load-repository.ts";

const mostHints = 15;

/** Describes where changed code is larger than we aim for, or returns nothing. */
export async function describeHints(folder: string): Promise<string> {
  const hints = await findHints(await loadRepository(folder));
  if (hints.length === 0) return "";
  const lines = hints
    .slice(0, mostHints)
    .map(({ file, line, message }) => `  ${file}:${line}  ${message}`);
  return `Could be simpler (${hints.length} hints, none of them fails):\n${lines.join("\n")}`;
}
