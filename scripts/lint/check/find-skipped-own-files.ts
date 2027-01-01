import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { Problem } from "./problem.ts";
import type { Repository } from "./repository.ts";

const register = "shared/ui-registry.json";
const codeFile = /\.(?:[cm]?[jt]sx?|css|py|sh)$/u;
const entry = /"(?<path>[^"\s]+\/[^"\s]+\.[a-z\d]+)"(?:\s*:\s*"(?<checksum>[a-f\d]{64})")?/gu;
const topFolder = /^[^/]+\//u;
const remedy = "Move it out of this folder when it is ours, or install it again when it is stock.";

/** The register can still name the top folder from before a move, so only the rest counts. */
function readChecksums(root: string): ReadonlyMap<string, string> {
  const text = readFileSync(join(root, register), "utf8");
  const entries = [...text.matchAll(entry)].map(({ groups }): readonly [string, string] => [
    (groups?.path ?? "").replace(topFolder, ""),
    groups?.checksum ?? "",
  ]);
  return new Map(entries.toSorted(([, left], [, right]) => left.localeCompare(right)));
}

function readChecksum(path: string): string {
  const text = readFileSync(path, "utf8").replaceAll("\r\n", "\n");
  return createHash("sha256").update(text).digest("hex");
}

function findFault(path: string, expected: string | undefined): string | undefined {
  if (expected === undefined) return `${register} does not list this skipped file. ${remedy}`;
  if (expected === "") return `${register} has no checksum of this skipped file as installed.`;
  if (expected === readChecksum(path)) return undefined;
  return `This skipped file changed after it was installed. ${remedy}`;
}

/** Finds our own code in the folders of installed files, which the checks skip. */
export function findSkippedOwnFiles({ root, skipped }: Repository): readonly Problem[] {
  if (!existsSync(join(root, register))) return [];
  const checksums = readChecksums(root);
  return skipped
    .filter((file) => codeFile.test(file))
    .flatMap((file) => {
      const message = findFault(join(root, file), checksums.get(file.replace(topFolder, "")));
      return message === undefined
        ? []
        : [{ file, line: 1, message, rule: "exceptions", weight: 1 }];
    });
}
