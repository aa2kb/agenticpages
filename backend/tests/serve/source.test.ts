import { expect, it } from "vitest";

import {
  frameTickets,
  siteShares,
  readers,
  sites,
  workspaceMembers,
  workspaces,
} from "../../db/schema";
import { frameEntry } from "../../lib/serve/source";
import { viewerProofIn } from "../support/harness";
import { addDomain, fetchHost, makeServeHarness, seedSite } from "../support/testkit";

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

it.each(["public", "private", "gated"] as const)(
  "only frames can use a %s ticket, even on nested paths",
  async (access) => {
    const h = makeServeHarness({ SOURCE_SITES: "acme" });
    const email = "reader@example.org";
    const { site } = await seedSite(h, {
      access,
      shares: [email],
      files: { "index.html": "page", "nested/a.css": "example" },
    });
    const url = await frameEntry(
      h.db,
      h.env,
      site,
      primary,
      access === "public" ? null : email,
      "/index.html?a=1#top",
    );
    expect(url).not.toContain(email);
    const path = url!.slice(new URL(url!).origin.length);
    const get = (p: string, headers: Record<string, string>) =>
      fetchHost(h, source, p, { headers });
    expect((await get(path, top)).status).toBe(404);
    expect((await get(path, { ...frame, referer: "https://another.example.org/" })).status).toBe(
      404,
    );
    const entered = await get(path, frame);
    expect(entered.status).toBe(303);
    expect(entered.headers.get("location")).toBe("/index.html?a=1#top");
    expect(entered.headers.get("set-cookie")).toContain("Partitioned");
    expect((await get(path, frame)).status).toBe(404);
    const cookie = entered.headers.get("set-cookie")!.split(";")[0]!;
    const page = await get("/", { ...frame, cookie });
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toContain(`https://${primary}`);
    expect(page.headers.get("cache-control")).toContain("no-store");
    expect((await get("/nested/a.css", { ...asset, cookie })).text).toBe("example");
    const measure = (origin: string, grant: string) =>
      fetchHost(h, source, "/__ap/measure", {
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
    for (const p of ["/", "/nested/a.css", "/?ap_raw=1"]) {
      expect((await get(p, { ...top, cookie })).status).toBe(404);
      expect((await get(p, { cookie })).status).toBe(404);
    }
    if (access === "private") {
      await h.db.delete(siteShares);
      expect((await get("/nested/a.css", { ...asset, cookie })).status).toBe(404);
    }
    await addDomain(h, site.id, "verified.example.org");
    await h.db.update(sites).set({ viewerEpoch: site.viewerEpoch + 1 });
    expect((await get("/", { ...frame, cookie })).status).toBe(404);
  },
);

it("rejects expired tickets and uninvited readers", async () => {
  const h = makeServeHarness({ SOURCE_SITES: "acme" });
  const { site } = await seedSite(h, { access: "private", shares: ["person@example.org"] });
  expect(await frameEntry(h.db, h.env, site, primary, "different@example.org", "/")).toBeNull();
  const url = new URL((await frameEntry(h.db, h.env, site, primary, "person@example.org", "/"))!);
  await h.db.update(frameTickets).set({ expiresAt: new Date(0) });
  expect((await fetchHost(h, source, url.pathname + url.search, { headers: frame })).status).toBe(
    404,
  );
});

it("keeps approved aliases on the canonical viewer and isolates asset URLs", async () => {
  const h = makeServeHarness({ SOURCE_SITES: "acme" });
  const { site } = await seedSite(h, {
    files: { "index.html": "site contents", "assets/logo.svg": "secret drawing" },
  });
  const custom = "example.org";
  await addDomain(h, site.id, custom);
  const read = async (parent: string) => {
    const shell = await fetchHost(h, parent, "/assets/logo.svg?ap_raw=1", { headers: top });
    expect(shell.text).toContain("/viewer/acme");
    expect(shell.text).toContain('rel="icon" href="data:image/svg+xml,');
    expect(shell.headers.get("content-security-policy")).toContain("img-src data:;");
    expect(shell.text).not.toContain("secret drawing");
    expect(shell.text).not.toContain(source);
    const proof = viewerProofIn(shell.text);
    return () =>
      h.get("/api/view/acme?path=/assets/logo.svg", {
        headers: { "X-AP-Viewer-Proof": proof },
      });
  };
  const primaryRequest = await read(primary);
  expect(
    (await fetchHost(h, custom, "/nested/?abc=1", { headers: top })).headers.get("location"),
  ).toBe(`https://${primary}/nested/?abc=1`);
  expect((await primaryRequest()).status).toBe(200);
  const plain = await h.get("/api/view/acme");
  expect(plain.data).toMatchObject({ frameUrl: null });
  expect(plain.body("viewer").page.viewerUrl).toBe(`https://${primary}`);
  expect(
    (await h.get("/api/view/acme", { headers: { "X-AP-Viewer-Proof": "wrong" } })).status,
  ).toBe(404);
  const embedded = await primaryRequest();
  expect(embedded.body("viewer").page.viewerUrl).toBe(`https://${primary}`);
  const ticket = new URL(embedded.field("frameUrl"));
  expect(ticket.hostname).toBe(source);
  const init = await fetchHost(h, source, ticket.pathname + ticket.search, { headers: frame });
  expect(init.status).toBe(303);
  expect(init.headers.get("location")).toBe("/assets/logo.svg");
  const cookie = init.headers.get("set-cookie")!.split(";")[0]!;
  expect(
    (await fetchHost(h, source, "/assets/logo.svg", { headers: { ...frame, cookie } })).text,
  ).toBe("secret drawing");
  expect(
    (await fetchHost(h, source, "/assets/logo.svg", { headers: { ...top, cookie } })).status,
  ).toBe(404);
});

it.each(["domain", "workspace"] as const)(
  "revokes %s access on the next asset request",
  async (access) => {
    const h = makeServeHarness({ SOURCE_SITES: "acme" });
    const { site, owner } = await seedSite(h);
    const { user, key } = await h.user("member@example.org");
    const outsider = await h.user("outside@example.net");
    await h.db.insert(workspaces).values({
      id: "test-workspace",
      name: "Testing",
      ownerId: owner.id,
      domain: "example.org",
      domainVerifiedAt: new Date(),
    });
    await h.db.update(sites).set({ workspaceId: "test-workspace", accessLevel: access });
    if (access === "workspace") {
      await h.db.insert(workspaceMembers).values({
        id: "membership",
        workspaceId: "test-workspace",
        email: user.email,
        userId: user.id,
        status: "active",
      });
    }
    const shell = await fetchHost(h, primary, "/", { headers: top });
    const endpoint = "/api/view/acme";
    const headers = { "X-AP-Viewer-Proof": viewerProofIn(shell.text) };
    expect((await h.get(endpoint, { headers })).field("access")).toBe("sign_in");
    const denied = await h.get(endpoint, { headers, key: outsider.key });
    expect(denied.field("access")).toBe("forbidden");
    const view = await h.get(endpoint, { headers, key });
    expect(view.field("access")).toBe("allow");
    const url = new URL(view.field("frameUrl"));
    const init = await fetchHost(h, source, url.pathname + url.search, { headers: frame });
    const cookie = init.headers.get("set-cookie")!.split(";")[0]!;
    const open = async () => fetchHost(h, source, "/index.html", { headers: { ...frame, cookie } });
    expect((await open()).status).toBe(200);
    if (access === "workspace") await h.db.delete(workspaceMembers);
    else await h.db.update(workspaces).set({ domainSharing: false });
    expect((await open()).status).toBe(404);
    expect((await h.get(endpoint, { headers, key })).data).toMatchObject({
      frameUrl: null,
    });
    expect(site.id).toBe(view.body("viewer").page.id);
  },
);

it("checks reader expiry and sign-out on pending and redeemed tickets", async () => {
  const h = makeServeHarness({ SOURCE_SITES: "acme" });
  const email = "reader@example.org";
  const { site } = await seedSite(h, { access: "gated" });
  await h.db.insert(readers).values({ email });
  const issue = (expires: number) =>
    frameEntry(h.db, h.env, site, primary, email, "/", { readerEpoch: 1, expires });
  expect(await issue(Date.now() - 1000)).toBeNull();
  const redeem = (u: URL) => fetchHost(h, source, u.pathname + u.search, { headers: frame });
  const first = await redeem(new URL((await issue(Date.now() + 60_000))!));
  const pending = new URL((await issue(Date.now() + 60_000))!);
  const cookie = first.headers.get("set-cookie")!.split(";")[0]!;
  await h.db.update(readers).set({ epoch: 2 });
  expect((await redeem(pending)).status).toBe(404);
  expect((await fetchHost(h, source, "/", { headers: { ...frame, cookie } })).status).toBe(404);
});

it("never redirects standalone sites to the app or serves an unconfigured source", async () => {
  const h = makeServeHarness({ SOURCE_SITES: "another" });
  await seedSite(h);
  const old = await fetchHost(h, primary, "/", { headers: top });
  expect(old.headers.has("location")).toBe(false);
  expect((await fetchHost(h, source, "/", { headers: frame })).status).toBe(404);
});

it("does not serve files through old internal routes or direct source URLs", async () => {
  const h = makeServeHarness({ SOURCE_SITES: "acme" });
  await seedSite(h);
  for (const host of [primary, source]) {
    for (const path of ["/__ap/file", "/__ap/enter", "/__ap/start", "/__ap/frame.js"]) {
      expect((await fetchHost(h, host, path, { headers: top })).status).toBe(404);
    }
  }
  for (const headers of [top, frame, asset, {}]) {
    expect((await fetchHost(h, source, "/index.html", { headers })).status).toBe(404);
  }
});
