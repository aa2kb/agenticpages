import { eq } from "drizzle-orm";
import { it, expect } from "vitest";

import { sites } from "../../db/schema";
import { required } from "../support/required";
import { fetchHost, makeServeHarness, seedSite } from "../support/testkit";

const host = "acme.agenticpages.test";
async function fixture(access: "public" | "gated" = "public") {
  const h = makeServeHarness();
  const { key } = await h.user();
  const ws = (await h.post("/api/workspaces", { key, json: { name: "Acme" } })).field("workspace");
  const { site } = await seedSite(h, { analytics: true, access });
  await h.db.update(sites).set({ workspaceId: ws.id }).where(eq(sites.id, site.id));
  const base = `/api/workspaces/${ws.id}`;
  const enable = (flag: boolean) =>
    h.patch(base, { key, json: { analyticsEnabled: true, detailedAnalytics: flag } });
  const report = (q: string, k = key) => h.get(`${base}/reports?${q}`, { key: k });
  const send = (data: unknown, cookie = "", path = "measure", headers = {}) => {
    const body = JSON.stringify(data);
    return fetchHost(h, host, `/__ap/${path}`, {
      method: "POST",
      body,
      headers: {
        origin: `https://${host}`,
        "content-type": "application/json",
        "content-length": String(body.length),
        cookie,
        ...headers,
      },
    });
  };
  const file = /data-file="([^"]+)"/.exec((await fetchHost(h, host)).text)?.[1];
  const common = {
    session: crypto.randomUUID(),
    browser: crypto.randomUUID(),
    version: 1,
    view: crypto.randomUUID(),
  };
  return {
    h,
    enable,
    send,
    report,
    timeline: (email: string) =>
      h.get(`${base}/visitors/${encodeURIComponent(email)}/timeline`, { key }),
    invite: (email: string) =>
      h.post(`/api/sites/${site.id}/shares`, { key, json: { email, notify: false } }),
    metric: (name: string) => h.get(`${base}/pages/metrics/${name}?ids=${site.id}`, { key }),
    directory: () => h.get(`${base}/pages?activity=30&view=sites`, { key }),
    dashboard: (q: string, k = key) => h.get(`${base}/dashboard/traffic?${q}`, { key: k }),
    site,
    view: { ...common, kind: "view", file, viewport: "Small", source: "Direct" },
    click: { ...common, kind: "click", target: "Link #1", id: crypto.randomUUID() },
  };
}
it("limits collection, counts clicked views once and paginates reports", async () => {
  const { h, enable, send, report, dashboard, directory, metric, site, view, click } =
    await fixture();
  expect((await send(view)).status).toBe(403);
  expect((await enable(true)).status).toBe(200);
  const html = (await fetchHost(h, host)).text;
  expect(html).toContain("measure.js");
  view.file = /data-file="([^"]+)"/.exec(html)?.[1];
  expect(view.file).toBeTruthy();
  expect((await fetchHost(h, host, "/", { headers: { dnt: "1" } })).text).not.toContain(
    "measure.js",
  );
  expect((await send(view, "", "measure", { "sec-gpc": "1" })).status).toBe(403);
  expect((await send({ ...view, foo: "secret" })).status).toBe(400);
  for (const data of [
    click,
    view,
    view,
    click,
    click,
    { ...click, id: crypto.randomUUID() },
    { ...view, view: crypto.randomUUID() },
  ]) {
    expect((await send(data)).status).toBe(204);
  }
  const activity = required((await directory()).body("activity").pages[0]).activity;
  expect(activity).toMatchObject({
    source: "measured",
    sessions: 1,
    clickedViews: 1,
    clicks: 2,
    comments: 0,
  });
  expect(activity.daily).toHaveLength(30);
  expect(activity.daily.at(-1)).toBe(2);
  const results = await Promise.all(["daily", "visits", "clicks", "clicked-views"].map(metric));
  expect(results.map((r) => r.field("items"))).toEqual([
    [{ id: site.id, daily: activity.daily }],
    [{ id: site.id, visits: 1 }],
    [{ id: site.id, clicks: 2 }],
    [{ id: site.id, clickedViews: 1, views: 2 }],
  ]);
  const dash = await dashboard("days=7&limit=3");
  expect(dash.data).toMatchObject({
    source: "measured",
    total: { views: 2, matched: 1, clicks: 2 },
    previous: { views: 0, matched: 0, clicks: 0 },
  });
  const weekCursor = dash.field("nextCursor");
  expect(dash.field("items")).toHaveLength(3);
  const next = await dashboard(`days=7&cursor=${weekCursor}`);
  expect(next.field("items")).toHaveLength(4);
  expect(next.field("items").at(-1)).toMatchObject({ views: 2, matched: 1, clicks: 2 });
  const bySite = await dashboard("group=site");
  expect(bySite.field("items")[0]).toMatchObject({ views: 2, matched: 1, clicks: 2 });
  expect((await dashboard(`group=site&days=7&cursor=${weekCursor}`)).status).toBe(400);
  expect((await dashboard("limit=101")).status).toBe(400);
  expect([403, 404]).toContain((await dashboard("", (await h.user()).key)).status);
  const total = await report("group=total");
  expect(total.data).toMatchObject({
    enabled: true,
    items: [{ sessions: 1, views: 2, clicks: 2, clickedViews: 1, clickRate: 50, signInRate: null }],
  });
  expect((await report("group=target")).field("items")[0]?.label).toContain("index.html");
  expect((await report("group=page")).field("items")[0]?.views).toBe(2);
  const first = (await report("group=timeline&limit=1")).body("traffic");
  expect(first.items).toHaveLength(1);
  const cursor = first.nextCursor;
  expect(cursor).toBeTruthy();
  expect((await report(`group=day&cursor=${cursor}`)).status).toBe(400);
  expect((await report(`group=timeline&cursor=${cursor}`)).field("items")).toHaveLength(3);
  expect((await report("group=site&limit=101")).status).toBe(400);
  expect((await report("group=city")).field("items")).toHaveLength(0);
  expect((await report("group=country&visitor=test@example.org")).status).toBe(400);
  expect((await report("group=day&days=90")).field("days")).toBe(90);
  expect((await report("group=target&session=bogus")).status).toBe(400);
  expect([403, 404]).toContain((await report("group=total", (await h.user()).key)).status);
  await enable(false);
  expect((await send(view)).status).toBe(403);
});
it("separates fresh sign-ins, verified views and reusing a session", async () => {
  const { h, enable, send, report, view, timeline, invite, click } = await fixture("gated");
  await enable(true);
  const email = "client@example.com";
  expect((await invite(email)).status).toBe(201);
  expect((await send({ email }, "", "gate/send-code")).status).toBe(200);
  const code = /\b(\d{6})\b/.exec(h.sent.at(-1)!.subject)![1]!;
  const signed = await send({ email, code }, "", "gate/verify-code");
  const cookie = signed.headers.get("set-cookie")!.split(";")[0]!;
  expect((await report("group=auth")).field("items")[0]).toMatchObject({
    attempts: 1,
    successes: 1,
    withoutView: 1,
  });
  expect((await send(view, cookie)).status).toBe(204);
  await send({ ...view, view: crypto.randomUUID() }, cookie);
  expect((await report("group=visitor&days=90")).data).toMatchObject({
    days: 30,
    items: [
      { key: email, attempts: 1, successes: 1, signInRate: 100, verifiedViews: 2, withoutView: 0 },
    ],
  });
  expect((await send(click, cookie)).status).toBe(204);
  const activity = await timeline(email);
  expect(activity.status).toBe(200);
  expect(activity.body("events").items.map((e) => e.type)).toEqual([
    "click",
    "view",
    "view",
    "sign_in",
    "invited",
  ]);
  for (const g of [
    "day",
    "hour",
    "device",
    "browserId",
    "session",
    "platform",
    "language",
    "browser",
    "version",
    "target",
    "source",
    "viewport",
    "region",
    "country",
  ]) {
    expect((await report(`group=${g}`)).status, g).toBe(200);
  }
});

it("keeps viewer opens separate, filters sites and fills empty UTC days", async () => {
  const { h, site, dashboard, metric } = await fixture();
  const { pageViewDays, comments } = await import("../../db/schema");
  const day = new Date().toISOString().slice(0, 10);
  await h.db.insert(pageViewDays).values([
    { siteId: site.id, visitor: "v", known: true, views: 4, day },
    { siteId: site.id, visitor: "x", known: false, views: 3, day },
  ]);
  await h.db
    .insert(comments)
    .values({ siteId: site.id, id: "open", authorEmail: "a@example.org", body: "Test" });
  expect((await metric("visits")).data).toEqual({
    source: "viewer",
    items: [{ id: site.id, visits: 7 }],
  });
  const days = Array.from({ length: 29 }, () => 0);
  expect((await metric("daily")).field("items")[0]?.daily).toEqual([...days, 7]);
  expect((await metric("clicks")).field("items")[0]?.clicks).toBeNull();
  expect((await metric("clicked-views")).field("items")[0]).toEqual({
    id: site.id,
    clickedViews: null,
    views: null,
  });
  const series = (await dashboard("days=90&limit=100")).body("traffic");
  expect(series).toMatchObject({
    source: "viewer",
    previous: null,
    total: { views: 7, matched: 4, clicks: null },
  });
  expect(series.items).toHaveLength(90);
  expect(series.items[0]?.views).toBe(0);
  expect((await dashboard("group=threads")).field("items")[0]).toMatchObject({
    openThreads: 1,
    views: 7,
  });
  expect((await dashboard("group=site&q=nomatch")).field("items")).toEqual([]);
  expect((await dashboard("source=measured")).field("total").views).toBe(0);
});

it("pages tied sites once, scopes filters and omits sites outside the workspace", async () => {
  const { h, site, dashboard } = await fixture();
  const other = (await seedSite(h, { subdomain: "second" })).site;
  await seedSite(h, { subdomain: "outside" });
  const [assigned] = await h.db.select().from(sites).where(eq(sites.id, site.id));
  await h.db
    .update(sites)
    .set({ workspaceId: assigned?.workspaceId ?? null, kind: "app" })
    .where(eq(sites.id, other.id));
  const first = (await dashboard("group=site&limit=1")).body("traffic");
  expect(first.nextCursor).toBeTruthy();
  const next = (await dashboard(`group=site&limit=1&cursor=${first.nextCursor}`)).body("traffic");
  expect(next.nextCursor).toBeNull();
  expect([first.items[0]?.key, next.items[0]?.key]).toEqual([site.id, other.id].sort());
  expect((await dashboard("group=site&kind=app")).field("items").map((i) => i.key)).toEqual([
    other.id,
  ]);
  expect((await dashboard(`group=site&kind=app&cursor=${first.nextCursor}`)).status).toBe(400);
});
