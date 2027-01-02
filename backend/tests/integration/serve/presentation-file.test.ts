import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { sites } from "../../../db/schema";
import { signToken } from "../../../lib/helpers/hash";
import { fromBase64Url } from "../../../lib/helpers/ids";
import { parseJson } from "../../../lib/helpers/parse-json";
import { openPresentation, SLIDES } from "../../support/presentation-fixture";
import { required } from "../../support/required";
import type { Fetched, ServeHarness } from "../../support/testkit";
import { fetchHost, makeServeHarness } from "../../support/testkit";

const pptx = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const workspaceHarness = (): ServeHarness => makeServeHarness({ WORKSPACE_VIEWER: "1" });

/** Ask for an address the way Microsoft's server does: no cookie, no referrer and no browser headers. */
const fetchAddress = (
  harness: ServeHarness,
  address: URL,
  init: RequestInit = {},
): Promise<Fetched> =>
  fetchHost(harness, address.hostname, { ...init, path: address.pathname + address.search });

function withToken(address: URL, token: string | null): URL {
  const changed = new URL(address);
  if (token === null) changed.searchParams.delete("token");
  else changed.searchParams.set("token", token);
  return changed;
}

/** The address with its own claims signed again after a change, so only that change can refuse it. */
async function resigned(
  harness: ServeHarness,
  address: URL,
  change: Record<string, unknown>,
): Promise<URL> {
  const body = required(required(address.searchParams.get("token")).split(".")[0]);
  const claims = parseJson(new TextDecoder().decode(fromBase64Url(body))) as object;
  const key = required(harness.env.TOKEN_ENCRYPTION_KEY);
  return withToken(address, await signToken(key, { ...claims, ...change }));
}

function expectRefused(response: Fetched, status: number): void {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.get("x-robots-tag")).toContain("noindex");
  expect(response.headers.has("content-disposition")).toBe(false);
}

describe("the signed file of a private presentation", () => {
  it("gives Microsoft's server the exact file without a cookie or browser headers", async () => {
    const harness = workspaceHarness();
    const { address, download } = await openPresentation(harness, "deck");
    const file = await fetchAddress(harness, address);
    expect(file.status).toBe(200);
    expect(file.bytes).toEqual(SLIDES);
    expect(address.hostname).toBe("deck.source.agenticpages.test");
    expect(address.pathname).toBe("/__ap/file/deck.pptx");
    expect(download.href).toBe(address.href);
    expect(file.headers.get("content-type")).toBe(pptx);
    expect(file.headers.get("content-disposition")).toBe('inline; filename="deck.pptx"');
    expect(file.headers.get("cache-control")).toBe("private, no-store");
    expect(file.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(file.headers.has("set-cookie")).toBe(false);
    expect(file.headers.has("access-control-allow-origin")).toBe(false);
  });

  it("answers HEAD and byte ranges", async () => {
    const harness = workspaceHarness();
    const { address } = await openPresentation(harness, "deck");
    const head = await fetchAddress(harness, address, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.headers.get("content-length")).toBe(String(SLIDES.byteLength));
    expect(head.headers.get("accept-ranges")).toBe("bytes");
    const part = await fetchAddress(harness, address, { headers: { range: "bytes=4-7" } });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe(`bytes 4-7/${SLIDES.byteLength}`);
    expect(part.bytes).toEqual(SLIDES.slice(4, 8));
  });

  it("keeps the real name of a file with spaces and other letters", async () => {
    const harness = workspaceHarness();
    const { address } = await openPresentation(harness, "deck", 'plans/Übersicht "Q1" 50%.pptx');
    expect(address.pathname).toBe("/__ap/file/%C3%9Cbersicht%20%22Q1%22%2050%25.pptx");
    const file = await fetchAddress(harness, address);
    expect(file.bytes).toEqual(SLIDES);
    expect(file.headers.get("content-disposition")).toBe(
      `inline; filename="_bersicht _Q1_ 50_.pptx"; filename*=UTF-8''%C3%9Cbersicht%20%22Q1%22%2050%25.pptx`,
    );
  });
});

describe("a signed file address that must not work", () => {
  it("refuses a wrong, missing, expired or older token and another page's token", async () => {
    const harness = workspaceHarness();
    const { address } = await openPresentation(harness, "deck");
    const other = await openPresentation(harness, "other");
    const otherToken = other.address.searchParams.get("token");
    const refused = [
      withToken(address, "bad"),
      withToken(address, null),
      withToken(address, otherToken),
      withToken(other.address, address.searchParams.get("token")),
      await resigned(harness, address, { exp: Date.now() - 1 }),
      await resigned(harness, address, { ep: undefined }),
      await resigned(harness, address, { t: "viewer" }),
    ];
    for (const link of refused) expectRefused(await fetchAddress(harness, link), 404);
    expect((await fetchAddress(harness, await resigned(harness, address, {}))).status).toBe(200);
  });

  it("stops at once when an invitation is removed or the page is archived", async () => {
    const harness = workspaceHarness();
    const { address, site, ownerKey } = await openPresentation(harness, "deck");
    expect((await fetchAddress(harness, address)).status).toBe(200);
    const listed = await harness.get(`/api/sites/${site.id}/shares`, { key: ownerKey });
    const share = required(listed.field("shares")[0]);
    const removed = await harness.delete(`/api/sites/${site.id}/shares/${share.id}`, {
      key: ownerKey,
    });
    expect(removed.status).toBe(200);
    expectRefused(await fetchAddress(harness, address), 404);
    const fresh = await resigned(harness, address, { ep: site.viewerEpoch + 1 });
    expect((await fetchAddress(harness, fresh)).status).toBe(200);
    await harness.db.update(sites).set({ archivedAt: new Date() }).where(eq(sites.id, site.id));
    expect((await fetchAddress(harness, fresh)).status).toBe(404);
  });
});

describe("the rest of the source host", () => {
  it("opens no other path, method or host", async () => {
    const harness = workspaceHarness();
    const { address } = await openPresentation(harness, "deck");
    for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) {
      expectRefused(await fetchAddress(harness, address, { method }), 404);
    }
    const paths = [
      "/deck.pptx",
      "/",
      "/__ap/file/",
      "/__ap/file/a/b",
      "/__ap/files",
      "/__ap/enter",
    ];
    for (const path of paths) {
      const changed = new URL(address);
      changed.pathname = path;
      expectRefused(await fetchAddress(harness, changed), 404);
    }
    const unknown = new URL(address);
    unknown.hostname = "missing.source.agenticpages.test";
    expect((await fetchAddress(harness, unknown)).status).toBe(404);
  });
});
