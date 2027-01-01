import type { Increase } from "./list-increases.ts";
import { listIncreases } from "./list-increases.ts";
import type { ListState } from "./list-state.ts";

/** What the comparison with the list means for this run. */
export type Verdict =
  | { readonly increases: readonly Increase[]; readonly kind: "list-grew" | "new-problems" }
  | { readonly kind: "same" | "shorter" };

/** Decides whether a repository passes: no new problems, and a list that only got shorter. */
export function judgeList({ committed, found, saved }: ListState): Verdict {
  const grown =
    committed?.rules === saved.rules ? listIncreases(saved.problems, committed.problems) : [];
  if (grown.length > 0) return { increases: grown, kind: "list-grew" };
  const increases = listIncreases(found.problems, saved.problems);
  if (increases.length > 0) return { increases, kind: "new-problems" };
  const isSame =
    listIncreases(saved.problems, found.problems).length === 0 && saved.rules === found.rules;
  return { kind: isSame ? "same" : "shorter" };
}
