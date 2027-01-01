import { describe, expect, it } from "vitest";

import { COMMANDS } from "../../src/commands";
import { pageOf } from "../../src/reference/page-of";
import { PAGES } from "../../src/reference/pages";

describe("CLI reference pages", () => {
  it("puts every command on a page and leaves no page empty", () => {
    const slugs = new Set(PAGES.map((page) => page.slug));
    for (const c of COMMANDS) expect(slugs.has(pageOf(c)), c.path).toBe(true);
    for (const page of PAGES.filter((x) => x.slug !== "index")) {
      expect(
        COMMANDS.some((c) => pageOf(c) === page.slug),
        page.slug,
      ).toBe(true);
    }
  });
});
