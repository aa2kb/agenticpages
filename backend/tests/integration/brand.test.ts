import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  faviconSvg,
  logoHorizontalSvg,
  logoSvg,
  markBody,
  markSvg,
  wordmarkSvg,
} from "../../lib/brand/brand";
import { errorPage } from "../../lib/serve/templates";

const asset = (path: string): string =>
  readFileSync(new URL(`../../public/${path}`, import.meta.url), "utf8");

describe("AgenticPages artwork", () => {
  it.each([
    ["", "#0E1833"],
    ["-white", "#FFFFFF"],
  ])("keeps shipped SVGs in sync with the boxed mark (%s)", (suffix, fill) => {
    for (const [name, render] of Object.entries({
      mark: markSvg,
      logo: logoSvg,
      "logo-horizontal": logoHorizontalSvg,
      wordmark: wordmarkSvg,
    })) {
      const svg = asset(`brand/${name}${suffix}.svg`);
      expect(svg).toBe(render(fill));
      if (name !== "wordmark") {
        expect(svg).toContain(markBody(fill));
        expect(svg).toContain('fill="#FF5C35"');
      }
    }
  });

  it("keeps the tab icon and the branded error page self-contained", () => {
    expect(asset("favicon.svg")).toBe(faviconSvg());
    for (const html of [faviconSvg(), errorPage("not_found", "https://example.org")]) {
      expect(html).toContain(markBody());
      expect(html).toContain("prefers-color-scheme:dark");
      expect(html).not.toMatch(/<(img|script|link) /);
    }
  });
});
