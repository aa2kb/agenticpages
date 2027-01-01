import { readFileSync } from "node:fs";
import { join } from "node:path";

import { isRecord } from "../check/is-record.ts";
import { listRecords } from "../check/list-records.ts";
import type { Repository } from "../check/repository.ts";
import { runLinter } from "../check/run-linter.ts";

/** The places in a file where the linter misses a return type. */
export type FileGaps = {
  readonly file: string;
  /** Counted in characters from the start of the file. */
  readonly offsets: readonly number[];
};

type Diagnostic = Readonly<Record<string, unknown>>;

const missingType = "typescript(explicit-function-return-type)";
const typeScript = /\.[cm]?tsx?$/u;

/** The linter counts bytes, and the compiler counts characters. */
function readOffset(text: Buffer, { labels }: Diagnostic): number {
  const [label] = listRecords(labels);
  const offset = isRecord(label?.span) ? Number(label.span.offset) : 0;
  return text.subarray(0, offset).toString("utf8").length;
}

function describeGaps(path: string, file: string, diagnostics: readonly Diagnostic[]): FileGaps {
  const text = readFileSync(path);
  return {
    file,
    offsets: diagnostics.map((item) => readOffset(text, item)),
  };
}

/** Finds every place where the linter misses a return type. */
export async function findGaps({ files, root }: Repository): Promise<readonly FileGaps[]> {
  if (!files.some((file) => typeScript.test(file))) return [];
  const report: unknown = JSON.parse(await runLinter(root));
  const diagnostics = listRecords(isRecord(report) ? report.diagnostics : []);
  const gaps = diagnostics.filter(({ code }) => code === missingType);
  const byFile = Map.groupBy(gaps, ({ filename }) => String(filename));
  return [...byFile].map(([file, found]) => describeGaps(join(root, file), file, found));
}
