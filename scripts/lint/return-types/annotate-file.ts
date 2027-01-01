import type { SourceFile } from "typescript/ast";
import { isArrowFunction } from "typescript/ast";
import type { Checker } from "typescript/sync";

import { describeReturnType } from "./describe-return-type.ts";
import type { FileGaps } from "./find-gaps.ts";
import { findOpenFunction } from "./find-open-function.ts";
import { hasRoom } from "./has-room.ts";
import type { Insertion } from "./insertion.ts";
import { listImports } from "./list-imports.ts";
import { planImports } from "./plan-imports.ts";
import { shortenType } from "./shorten-type.ts";
import type { NeededName } from "./shorten-type.ts";
import { writeImports } from "./write-imports.ts";

type OpenFile = {
  readonly checker: Checker;
  readonly gaps: FileGaps;
  readonly source: SourceFile;
};

type Annotation = Insertion & { readonly names: readonly NeededName[] };

/** The line width of the formatter. */
const maxWidth = 100;

/** Tells whether the formatter keeps the line in one piece after the insertion. */
function fitsOnLine(text: string, insertion: Insertion): boolean {
  const start = text.lastIndexOf("\n", insertion.position - 1) + 1;
  const end = text.indexOf("\n", insertion.position);
  const width = (end === -1 ? text.length : end) - start;
  return width + insertion.text.length <= maxWidth;
}

function listAnnotations({ checker, gaps, source }: OpenFile): readonly Annotation[] {
  return gaps.offsets.flatMap((offset) => {
    const open = findOpenFunction(source, offset);
    const type = open === undefined ? open : shortenType(describeReturnType(checker, open));
    if (open === undefined || type === undefined) return [];
    const annotation = { position: open.position, text: `: ${type.text}` };
    // A callback on one line may have one-letter names, so it stays on one line.
    const mayAddLines = !isArrowFunction(open.node) && hasRoom(source, open.node);
    if (!mayAddLines && !fitsOnLine(source.text, annotation)) return [];
    return [{ ...annotation, names: type.names }];
  });
}

/** Inserts from the end to the start, so that the earlier positions stay right. */
function insertAll(text: string, insertions: readonly Insertion[]): string {
  let result = text;
  for (const item of insertions.toSorted((first, second) => second.position - first.position)) {
    result = `${result.slice(0, item.position)}${item.text}${result.slice(item.position)}`;
  }
  return result;
}

/** Returns the text of a file with the return types that the compiler can name. */
export function annotateFile(file: OpenFile): string {
  const { source } = file;
  const annotations = listAnnotations(file);
  const imports = listImports(source);
  const plan = planImports(
    annotations.flatMap(({ names }) => names),
    { hasRoom: hasRoom(source), imports, text: source.text },
  );
  const ready = annotations.filter(({ names }) => names.every(({ name }) => plan.has(name)));
  const used = new Set(ready.flatMap(({ names }) => names.map(({ name }) => name)));
  return insertAll(source.text, [...ready, ...writeImports(plan, used, imports)]);
}
