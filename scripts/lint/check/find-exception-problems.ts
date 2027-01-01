import { join } from "node:path";

import { findListPath } from "./find-list-path.ts";
import type { DisableComment } from "./list-disable-comments.ts";
import { listDisableComments } from "./list-disable-comments.ts";
import { listRecords } from "./list-records.ts";
import type { Problem } from "./problem.ts";
import { readJsonFile } from "./read-json-file.ts";
import type { Repository } from "./repository.ts";

const fewestWords = 3;

type Approval = { readonly file: string; readonly rule: string };

function listApprovals(path: string): readonly Approval[] {
  return listRecords(readJsonFile(path)).map(({ file, rule }) => ({
    file: String(file),
    rule: String(rule),
  }));
}

function findCommentFaults(
  comment: DisableComment,
  approvals: readonly Approval[],
): readonly string[] {
  const { file, reason, rules, scope } = comment;
  const unapproved = rules.filter(
    (rule) => !approvals.some((approval) => approval.file === file && approval.rule === rule),
  );
  return [
    ...(rules.length === 0 ? ["Name the rule that this comment switches off."] : []),
    ...(scope === "file" ? ["Switch a rule off for one line, never for a whole file."] : []),
    ...(reason.split(/\s+/u).length < fewestWords ? ["Give the reason after ` -- `."] : []),
    ...unapproved.map((rule) => `The exception for ${rule} is not on the exceptions list.`),
  ];
}

/** Every ignore pattern counts as an exception too, under the rule name `ignored-files`. */
function listIgnoredFiles({ ignored }: Repository): readonly DisableComment[] {
  return ignored.map((file) => ({
    file,
    line: 1,
    reason: "See the exceptions list",
    rules: ["ignored-files"],
    scope: "line",
  }));
}

/** Checks that every switched-off rule has a reason and is on the reviewed list, and the reverse. */
export function findExceptionProblems(repository: Repository): readonly Problem[] {
  const listPath = findListPath(repository.root, "lint-exceptions.json");
  const approvals = listApprovals(join(repository.root, listPath));
  const comments = [...listDisableComments(repository), ...listIgnoredFiles(repository)];
  const faults = comments.flatMap((comment) =>
    findCommentFaults(comment, approvals).map((message) => ({ ...comment, message })),
  );
  const unused = approvals
    .filter(
      ({ file, rule }) =>
        !comments.some((comment) => comment.file === file && comment.rules.includes(rule)),
    )
    .map(({ file, rule }) => ({
      file: listPath,
      line: 1,
      message: `The exception for ${rule} in ${file} is no longer used. Remove it.`,
    }));
  return [...faults, ...unused].map(({ file, line, message }) => ({
    file,
    line,
    message,
    rule: "exceptions",
    weight: 1,
  }));
}
