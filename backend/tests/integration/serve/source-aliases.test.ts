import { expect, it } from "vitest";

import { readers, sites, workspaceMembers, workspaces } from "../../../db/schema";
import { frameEntry } from "../../../lib/serve/source";
import type { TestResponse } from "../../support/harness";
import { viewerProofIn } from "../../support/harness";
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

it("keeps approved aliases on the canonical viewer and isolates asset URLs", async () => {
  const harness = makeServeHarness({ SOURCE_SITES: "acme" });
  const { site } = await seedSite(harness, {
    files: { "index.html": "site contents", "assets/logo.svg": "secret drawing" },
  });
  const custom = "example.org";
  await addDomain(harness, site.id, { hostname: custom });
  const primaryRequest = await assertAlias(harness, primary);
  expect(
    (await fetchHost(harness, custom, { path: "/nested/?abc=1", headers: top })).headers.get(
      "location",
    ),
  ).toBe(`https://${primary}/nested/?abc=1`);
  expect((await primaryRequest()).status).toBe(200);
  const plain = await harness.get("/api/view/acme");
  expect(plain.data).toMatchObject({ frameUrl: null });
  expect(plain.body("viewer").page.viewerUrl).toBe(`https://${primary}`);
  expect(
    (await harness.get("/api/view/acme", { headers: { "X-AP-Viewer-Proof": "wrong" } })).status,
  ).toBe(404);
  const embedded = await primaryRequest();
  expect(embedded.body("viewer").page.viewerUrl).toBe(`https://${primary}`);
  const ticket = new URL(embedded.field("frameUrl"));
  expect(ticket.hostname).toBe(source);
  const init = await fetchHost(harness, source, {
    path: ticket.pathname + ticket.search,
    headers: frame,
  });
  expect(init.status).toBe(303);
  expect(init.headers.get("location")).toBe("/assets/logo.svg");
  const cookie = init.headers.get("set-cookie")!.split(";")[0]!;
  expect(
    (await fetchHost(harness, source, { path: "/assets/logo.svg", headers: { ...frame, cookie } }))
      .text,
  ).toBe("secret drawing");
  expect(
    (await fetchHost(harness, source, { path: "/assets/logo.svg", headers: { ...top, cookie } }))
      .status,
  ).toBe(404);
});

it.each(["domain", "workspace"] as const)(
  "revokes %s access on the next asset request",
  async (access) => {
    const harness = makeServeHarness({ SOURCE_SITES: "acme" });
    const { site, owner } = await seedSite(harness);
    const { user, key } = await harness.user("member@example.org");
    const outsider = await harness.user("outside@example.net");
    await harness.db.insert(workspaces).values({
      id: "test-workspace",
      name: "Testing",
      ownerId: owner.id,
      domain: "example.org",
      domainVerifiedAt: new Date(),
    });
    await harness.db.update(sites).set({ workspaceId: "test-workspace", accessLevel: access });
    if (access === "workspace") {
      await harness.db.insert(workspaceMembers).values({
        id: "membership",
        workspaceId: "test-workspace",
        email: user.email,
        userId: user.id,
        status: "active",
      });
    }
    const shell = await fetchHost(harness, primary, { path: "/", headers: top });
    const endpoint = "/api/view/acme";
    const headers = { "X-AP-Viewer-Proof": viewerProofIn(shell.text) };
    expect((await harness.get(endpoint, { headers })).field("access")).toBe("sign_in");
    const denied = await harness.get(endpoint, { headers, key: outsider.key });
    expect(denied.field("access")).toBe("forbidden");
    const view = await harness.get(endpoint, { headers, key });
    expect(view.field("access")).toBe("allow");
    const url = new URL(view.field("frameUrl"));
    const init = await fetchHost(harness, source, {
      path: url.pathname + url.search,
      headers: frame,
    });
    const cookie = init.headers.get("set-cookie")!.split(";")[0]!;
    const open = async (): Promise<Fetched> =>
      fetchHost(harness, source, { path: "/index.html", headers: { ...frame, cookie } });
    expect((await open()).status).toBe(200);
    if (access === "workspace") await harness.db.delete(workspaceMembers);
    else await harness.db.update(workspaces).set({ domainSharing: false });
    expect((await open()).status).toBe(404);
    expect((await harness.get(endpoint, { headers, key })).data).toMatchObject({
      frameUrl: null,
    });
    expect(site.id).toBe(view.body("viewer").page.id);
  },
);

it("checks reader expiry and sign-out on pending and redeemed tickets", async () => {
  const harness = makeServeHarness({ SOURCE_SITES: "acme" });
  const email = "reader@example.org";
  const { site } = await seedSite(harness, { access: "gated" });
  await harness.db.insert(readers).values({ email });
  const issue = (expires: number): Promise<string | null> =>
    frameEntry(harness.db, harness.env, {
      site,
      parent: primary,
      email,
      path: "/",
      credential: { readerEpoch: 1, expires },
    });
  expect(await issue(Date.now() - 1000)).toBeNull();
  const redeem = (url: URL): Promise<Fetched> =>
    fetchHost(harness, source, { path: url.pathname + url.search, headers: frame });
  const first = await redeem(new URL((await issue(Date.now() + 60_000))!));
  const pending = new URL((await issue(Date.now() + 60_000))!);
  const cookie = first.headers.get("set-cookie")!.split(";")[0]!;
  await harness.db.update(readers).set({ epoch: 2 });
  expect((await redeem(pending)).status).toBe(404);
  expect(
    (await fetchHost(harness, source, { path: "/", headers: { ...frame, cookie } })).status,
  ).toBe(404);
});

it("never redirects standalone sites to the app or serves an unconfigured source", async () => {
  const harness = makeServeHarness({ SOURCE_SITES: "another" });
  await seedSite(harness);
  const old = await fetchHost(harness, primary, { path: "/", headers: top });
  expect(old.headers.has("location")).toBe(false);
  expect((await fetchHost(harness, source, { path: "/", headers: frame })).status).toBe(404);
});

it("does not serve files through old internal routes or direct source URLs", async () => {
  const harness = makeServeHarness({ SOURCE_SITES: "acme" });
  await seedSite(harness);
  for (const host of [primary, source]) {
    for (const path of ["/__ap/enter", "/__ap/start", "/__ap/frame.js"]) {
      expect((await fetchHost(harness, host, { path, headers: top })).status).toBe(404);
    }
  }
  const unsigned = { path: "/__ap/file", headers: top };
  expect((await fetchHost(harness, primary, unsigned)).status).toBe(404);
  // The source host checks the signature of this one address, so a missing one is refused there.
  expect((await fetchHost(harness, source, unsigned)).status).toBe(403);
  for (const headers of [top, frame, asset, {}]) {
    expect((await fetchHost(harness, source, { path: "/index.html", headers })).status).toBe(404);
  }
});

async function assertAlias(
  harness: ServeHarness,
  parent: string,
): Promise<() => Promise<TestResponse>> {
  const shell = await fetchHost(harness, parent, {
    path: "/assets/logo.svg?ap_raw=1",
    headers: top,
  });
  expect(shell.text).toContain("/viewer/acme");
  expect(shell.text).toContain('rel="icon" href="data:image/svg+xml,');
  expect(shell.headers.get("content-security-policy")).toContain("img-src data:;");
  expect(shell.text).not.toContain("secret drawing");
  expect(shell.text).not.toContain(source);
  const proof = viewerProofIn(shell.text);
  return () =>
    harness.get("/api/view/acme?path=/assets/logo.svg", {
      headers: { "X-AP-Viewer-Proof": proof },
    });
}
