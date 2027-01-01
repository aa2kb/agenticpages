import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Repository } from "./repository.ts";

/** A comment in the code that switches rules off. */
export type DisableComment = {
  readonly file: string;
  readonly line: number;
  readonly reason: string;
  readonly rules: readonly string[];
  /** Whether it covers more than one line of code. */
  readonly scope: "file" | "line";
};

const checked = /\.(?:[cm]?[jt]sx?|py|sh)$/u;
const linterComment =
  /(?:\/\/|\/\*)\s*(?:oxlint|eslint)-disable(?<kind>-next-line|-line)?(?<rest>[^*\n]*)/u;
const compilerComment =
  /(?:\/\/|\/\*)\s*(?<name>@ts-(?:expect-error|ignore|nocheck))(?<rest>[^*\n]*)/u;
const scriptComment =
  /#\s*(?<name>noqa|ruff:\s*noqa|type:\s*ignore|shellcheck disable)(?<rest>.*)$/u;
const separator = /\s--\s|\s#\s/u;

type ParsedComment = Omit<DisableComment, "file" | "line">;

function splitReason(rest = ""): { readonly names: string; readonly reason: string } {
  const [names = "", reason = ""] = rest.split(separator);
  return { names, reason: reason.trim() };
}

function parseLinterComment(text: string): ParsedComment | undefined {
  const found = linterComment.exec(text)?.groups;
  if (found === undefined) return undefined;
  const { names, reason } = splitReason(found.rest);
  const rules = names
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  return { reason, rules, scope: found.kind === undefined ? "file" : "line" };
}

function parseOtherComment(text: string): ParsedComment | undefined {
  const found = (compilerComment.exec(text) ?? scriptComment.exec(text))?.groups;
  if (found?.name === undefined) return undefined;
  const { names, reason } = splitReason(found.rest);
  const isWholeFile = found.name === "@ts-nocheck" || found.name.startsWith("ruff");
  const rules = names.match(/[A-Z]+\d+/gu) ?? [found.name];
  return { reason, rules, scope: isWholeFile ? "file" : "line" };
}

/** Lists every comment that switches a rule off, in code and scripts. */
export function listDisableComments({ files, root }: Repository): readonly DisableComment[] {
  return files
    .filter((file) => checked.test(file))
    .flatMap((file) =>
      readFileSync(join(root, file), "utf8")
        .split("\n")
        .flatMap((text, index) => {
          const comment = parseLinterComment(text) ?? parseOtherComment(text);
          return comment === undefined ? [] : [{ ...comment, file, line: index + 1 }];
        }),
    );
}
