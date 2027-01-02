import { existsSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vitest";

import { getDoc } from "../support/contract-helpers";
import { makeHarness } from "../support/harness";

const CONTENT = join(import.meta.dirname, "../../../docs/content");
const DOC_LINK = /(?<![\w./-])(?:https:\/\/agenticpages\.test)?(?<path>\/docs(?:\/[\w-]+)*)/gu;
/** Pages that are not written as a file in `docs/content`. */
const BUILT_PAGES: ReadonlySet<string> = new Set(["/docs", "/docs/api-reference"]);

/** The documentation paths named in any text of the document. */
function listDocLinks(value: unknown): string[] {
  if (typeof value === "string") {
    return [...value.matchAll(DOC_LINK)].map((match) => match.groups?.path ?? "");
  }
  if (value === null || typeof value !== "object") return [];
  return Object.values(value).flatMap((item) => listDocLinks(item));
}

/** `/docs/cli` and the pages below it are in `content/cli`, every other page is in `content/guides`. */
function hasPage(path: string): boolean {
  if (BUILT_PAGES.has(path)) return true;
  const file = path === "/docs/cli" ? "cli/index" : path.replace(/^\/docs\/(?!cli\/)/u, "guides/");
  return existsSync(join(CONTENT, `${file.replace(/^\/docs\//u, "")}.mdx`));
}

it("links only to documentation pages that exist", async () => {
  const links = new Set(listDocLinks(await getDoc(makeHarness())));
  expect([...links].filter((path) => !hasPage(path))).toEqual([]);
  expect(links).toContain("/docs/api");
});

it("finds a page for the guides and the CLI reference, and none for a missing page", () => {
  for (const path of ["/docs/api", "/docs/cli", "/docs/cli/sites"]) {
    expect(hasPage(path), path).toBe(true);
  }
  expect(hasPage("/docs/api-conventions")).toBe(false);
  expect(hasPage("/docs/cli/missing")).toBe(false);
});
