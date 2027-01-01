import { readFileSync } from "node:fs";

const stringOrComment = /(?<text>"(?:\\.|[^"\\])*")|\/\*[^]*?\*\/|\/\/[^\n]*/gu;
const stringOrLastComma = /(?<text>"(?:\\.|[^"\\])*")|,(?=\s*[\]}])/gu;

/** Reads a settings file that may have comments and trailing commas, which plain JSON refuses. */
export function readCommentedJson(path: string): unknown {
  const text = readFileSync(path, "utf8");
  const plain = text
    .replaceAll(stringOrComment, "$<text>")
    .replaceAll(stringOrLastComma, "$<text>");
  return JSON.parse(plain) as unknown;
}
