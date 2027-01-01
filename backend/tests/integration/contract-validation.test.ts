import { afterEach, expect, it, vi } from "vitest";

import { siteShares } from "../../db/schema";
import { MAX_PATH_DEPTH, normalizePath } from "../../lib/helpers/paths";
import { MAX_SHARES_PER_SITE } from "../../lib/routes/shares";
import { expectError } from "../support/contract-helpers";
import { makeHarness } from "../support/harness";

afterEach(() => vi.restoreAllMocks());
it("normalises file paths and refuses unsafe ones", () => {
  expect(normalizePath(String.raw`./a\b/c.html`)).toBe("a/b/c.html");
  expect(normalizePath("/index.html")).toBe("index.html");
  for (const bad of [
    "",
    "a/../b",
    "../x",
    "a//b",
    "a/./b",
    "a\u0000b",
    "x".repeat(513),
    `${"d/".repeat(MAX_PATH_DEPTH + 1)}f`,
    `${"n".repeat(256)}.html`,
  ]) {
    expect(() => normalizePath(bad), JSON.stringify(bad.slice(0, 40))).toThrow();
  }
  expect(normalizePath(`${"d/".repeat(MAX_PATH_DEPTH)}f`)).toMatch(/f$/);
});

it("refuses unsafe paths through the API", async () => {
  const harness = makeHarness();
  const { key } = await harness.user();
  const site = (await harness.post("/api/sites", { key, json: { name: "Paths" } })).field("site");
  for (const path of ["../etc/passwd", "a/../../b", "x\u0000.html"]) {
    const response = await harness.post(`/api/sites/${site.id}/versions/0/manifest`, {
      key,
      json: { files: [{ path, sha256: "a".repeat(64), size: 1 }] },
    });
    expect(response.status, path).toBe(400);
  }
});

it("refuses reserved names for sites and for domains on our domain", async () => {
  const harness = makeHarness({ RESERVED_EXTRA: "taken-by-dns" });
  const { key } = await harness.user();
  for (const subdomain of ["admin", "api", "taken-by-dns", "xn--abc"]) {
    expectError(
      await harness.post("/api/sites", { key, json: { subdomain } }),
      400,
      "invalid_subdomain",
    );
  }
  const site = (await harness.post("/api/sites", { key, json: { name: "Fine" } })).field("site");
  for (const name of ["www", "taken-by-dns"]) {
    expectError(
      await harness.post(`/api/sites/${site.id}/domains`, { key, json: { name } }),
      400,
      "invalid_domain",
    );
  }
  expect((await harness.get("/api/sites", { key })).field("sites").map((s) => s.id)).toEqual([
    site.id,
  ]);
});

it("lowercases and checks share emails, and caps shares per site", async () => {
  const harness = makeHarness();
  const { key } = await harness.user();
  const site = (await harness.post("/api/sites", { key, json: { name: "Shared" } })).field("site");
  expect(
    (
      await harness.post(`/api/sites/${site.id}/shares`, {
        key,
        json: { email: "  Ann@Example.COM " },
      })
    ).field("share").email,
  ).toBe("ann@example.com");
  expectError(
    await harness.post(`/api/sites/${site.id}/shares`, {
      key,
      json: { email: "not-an-email" },
    }),
    400,
    "invalid_request",
  );
  const rows = Array.from({ length: MAX_SHARES_PER_SITE - 1 }, (_, i) => ({
    id: `sh_fill${i}`,
    siteId: site.id,
    email: `p${i}@example.com`,
  }));
  for (let i = 0; i < rows.length; i += 100) {
    await harness.db.insert(siteShares).values(rows.slice(i, i + 100));
  }
  expectError(
    await harness.post(`/api/sites/${site.id}/shares`, {
      key,
      json: { email: "one-too-many@example.com" },
    }),
    409,
    "too_many_shares",
  );
});
