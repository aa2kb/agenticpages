import { join } from "node:path";

import { countProblems } from "./count-problems.ts";
import { createList } from "./create-list.ts";
import { describeIncreases } from "./describe-increases.ts";
import { findListPath } from "./find-list-path.ts";
import { findProblems } from "./find-problems.ts";
import { fingerprintRules } from "./fingerprint-rules.ts";
import { fixRepository } from "./fix-repository.ts";
import { isBeingAdopted } from "./is-being-adopted.ts";
import { judgeList } from "./judge-list.ts";
import type { ListState } from "./list-state.ts";
import { loadRepository } from "./load-repository.ts";
import { parseKnownProblems } from "./parse-known-problems.ts";
import type { Options } from "./parse-options.ts";
import type { Problem } from "./problem.ts";
import { readCommittedList } from "./read-committed-list.ts";
import { readJsonFile } from "./read-json-file.ts";
import { refuseWrongIdentity } from "./refuse-wrong-identity.ts";
import type { Repository } from "./repository.ts";
import { requireInstalls } from "./require-installs.ts";
import { shortenList } from "./shorten-list.ts";
import { sumCounts } from "./sum-counts.ts";

async function loadListState(
  { root }: Repository,
  path: string,
  problems: readonly Problem[],
): Promise<ListState> {
  const rules = fingerprintRules();
  const found = { problems: countProblems(problems), rules };
  const saved = parseKnownProblems(readJsonFile(join(root, path)));
  const committed = await readCommittedList(root, path);
  return { committed, found, saved: saved ?? { problems: {}, rules } };
}

const neverListed = /^(?:exceptions|settings|TS\d+)$/u;

/** Exceptions, settings and types must be right today, so they never go on the list. */
function refuseFaults({ name }: Repository, problems: readonly Problem[]): void {
  const faults = problems.filter(({ rule }) => neverListed.test(rule));
  if (faults.length === 0) return;
  const lines = faults.map(({ file, line, message }) => `  ${file}:${line}  ${message}`);
  throw new Error(
    `${name}: ${faults.length} type errors, exceptions or settings must be repaired first.\n${lines.join("\n")}`,
  );
}

/** Checks one repository. Returns what to print, and throws when it does not pass. */
export async function checkRepository(folder: string, options: Options): Promise<string> {
  const repository = await loadRepository(folder);
  if (options.list === "stage") {
    await refuseWrongIdentity(repository.root);
    if (await isBeingAdopted(repository.root)) {
      return `${repository.name}: not checked. The main branch does not follow the standard yet.`;
    }
  }
  requireInstalls(repository);
  if (options.shouldFix) await fixRepository(repository);
  const problems = await findProblems(repository);
  refuseFaults(repository, problems);
  const path = findListPath(repository.root, "lint-known-problems.json");
  const state = await loadListState(repository, path, problems);
  if (options.list === "create") return createList(repository, path, state);
  const verdict = judgeList(state);
  switch (verdict.kind) {
    case "list-grew": {
      throw new Error(`${repository.name}: ${path} got longer. It can only get shorter.`);
    }
    case "new-problems": {
      const places = describeIncreases(verdict.increases, problems);
      throw new Error(`${repository.name}: new problems.\n${places}`);
    }
    case "shorter": {
      return shortenList(repository, path, { mode: options.list, state });
    }
    case "same": {
      return `${repository.name}: passed. Known problems: ${sumCounts(state.found.problems)}.`;
    }
  }
}
