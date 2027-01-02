import { expect, it } from "vitest";

import type { Site } from "../../../db/schema";
import { frameTickets, siteShares, sites } from "../../../db/schema";
import { frameEntry } from "../../../lib/serve/source";
import type { Fetched, ServeHarness } from "../../support/testkit";
import { addDomain, fetchHost, makeServeHarness, seedSite } from "../../support/testkit";

const primary = "acme.agenticpages.test";
const source = "acme.source.agenticpages.test";
const frame = {
  "sec-fetch-dest": "iframe",
  "sec-fetch-mode": "navigate",
  referer: "https://app.agenticpages.test/",
};
const top = { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate" };
const asset = {
  "sec-fetch-dest": "style",
  "sec-fetch-mode": "no-cors",
  referer: `https://${source}/`,
};
const plugins = ["embed", "object"].map((dest) => ({
  "sec-fetch-dest": dest,
  "sec-fetch-mode": "navigate",
  referer: `https://${source}/`,
}));

async function issueTicket(
  access: "public" | "private" | "gated",
): Promise<{ harness: ServeHarness; site: Site; path: string }> {
  const harness = makeServeHarness({ SOURCE_SITES: "acme" });
  const email = "reader@example.org";
  const { site } = await seedSite(harness, {
    access,
    shares: [email],
    files: { "index.html": "page", "nested/a.css": "example" },
  });
  const url = await frameEntry(harness.db, harness.env, {
    site,
    parent: primary,
    email: access === "public" ? null : email,
    path: "/index.html?a=1#top",
  });
  expect(url).not.toContain(email);
  const path = url!.slice(new URL(url!).origin.length);
  return { harness, site, path };
}
it.each(["public", "private", "gated"] as const)(
  "only frames can use a %s ticket, even on nested paths",
  async (access) => {
    const { harness, site, path } = await issueTicket(access);
    const getResource = (requestPath: string, headers: Record<string, string>): Promise<Fetched> =>
      fetchHost(harness, source, { path: requestPath, headers });
    expect((await getResource(path, top)).status).toBe(404);
    expect(
      (await getResource(path, { ...frame, referer: "https://another.example.org/" })).status,
    ).toBe(404);
    const entered = await getResource(path, frame);
    expect(entered.status).toBe(303);
    expect(entered.headers.get("location")).toBe("/index.html?a=1#top");
    expect(entered.headers.get("set-cookie")).toContain("Partitioned");
    expect((await getResource(path, frame)).status).toBe(404);
    const cookie = entered.headers.get("set-cookie")!.split(";")[0]!;
    const page = await getResource("/", { ...frame, cookie });
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toContain(`https://${primary}`);
    expect(page.headers.get("cache-control")).toContain("no-store");
    expect((await getResource("/nested/a.css", { ...asset, cookie })).text).toBe("example");
    const measure = (origin: string, grant: string): Promise<Fetched> =>
      fetchHost(harness, source, {
        path: "/__ap/measure",
        method: "POST",
        body: "{}",
        headers: {
          origin,
          cookie: grant,
          "content-type": "application/json",
          "content-length": "2",
          "sec-fetch-mode": "cors",
          "sec-fetch-site": "same-origin",
          "sec-fetch-dest": "empty",
        },
      });
    // Bad event payload reaches validation only with a valid grant and same-origin POST.
    expect((await measure(`https://${source}`, cookie)).status).toBe(400);
    expect((await measure(`https://${source}`, "")).status).toBe(404);
    expect((await measure("https://example.org", cookie)).status).toBe(404);
    for (const requestPath of ["/", "/nested/a.css", "/?ap_raw=1"]) {
      expect((await getResource(requestPath, { ...top, cookie })).status).toBe(404);
      expect((await getResource(requestPath, { cookie })).status).toBe(404);
    }
    if (access === "private") {
      await harness.db.delete(siteShares);
      expect((await getResource("/nested/a.css", { ...asset, cookie })).status).toBe(404);
    }
    await addDomain(harness, site.id, { hostname: "verified.example.org" });
    await harness.db.update(sites).set({ viewerEpoch: site.viewerEpoch + 1 });
    expect((await getResource("/", { ...frame, cookie })).status).toBe(404);
  },
);

it("loads embedded files only from the page itself and only with access", async () => {
  const { harness, path } = await issueTicket("private");
  const statusOf = async (requestPath: string, headers: Record<string, string>): Promise<number> =>
    (await fetchHost(harness, source, { path: requestPath, headers })).status;
  // A ticket opens a frame only, so these refusals leave it unused.
  for (const plugin of plugins) {
    expect(await statusOf(path, { ...plugin, referer: frame.referer })).toBe(404);
  }
  const entered = await fetchHost(harness, source, { path, headers: frame });
  const cookie = entered.headers.get("set-cookie")!.split(";")[0]!;
  for (const plugin of plugins) {
    expect(await statusOf("/nested/a.css", { ...plugin, cookie })).toBe(200);
    expect(await statusOf("/nested/a.css", plugin)).toBe(404);
    for (const referer of [frame.referer, "https://another.example.org/", ""]) {
      expect(await statusOf("/nested/a.css", { ...plugin, cookie, referer })).toBe(404);
    }
  }
});

it("rejects expired tickets and uninvited readers", async () => {
  const harness = makeServeHarness({ SOURCE_SITES: "acme" });
  const { site } = await seedSite(harness, { access: "private", shares: ["person@example.org"] });
  expect(
    await frameEntry(harness.db, harness.env, {
      site,
      parent: primary,
      email: "different@example.org",
      path: "/",
    }),
  ).toBeNull();
  const url = new URL(
    (await frameEntry(harness.db, harness.env, {
      site,
      parent: primary,
      email: "person@example.org",
      path: "/",
    }))!,
  );
  await harness.db.update(frameTickets).set({ expiresAt: new Date(0) });
  expect(
    (await fetchHost(harness, source, { path: url.pathname + url.search, headers: frame })).status,
  ).toBe(404);
});
