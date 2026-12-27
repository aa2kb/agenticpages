import { eq } from "drizzle-orm";
import { it, expect } from "vitest";
import { sites } from "../../db/schema";
import { fetchHost, makeServeHarness, seedSite } from "../support/testkit";
const host = "acme.agenticpages.test";
async function fixture(access: "public" | "gated" = "public") {
  const h = makeServeHarness();
  const { key } = await h.user();
  const ws = (await h.call("POST", "/api/workspaces", { key, json: { name: "Acme" } })).data.workspace;
  const { site } = await seedSite(h, { analytics: true, access });
  await h.db.update(sites).set({ workspaceId: ws.id }).where(eq(sites.id, site.id));
  const base = "/api/workspaces/" + ws.id;
  const enable = (flag: boolean) => h.call("PATCH", base, { key, json: { analyticsEnabled: true, detailedAnalytics: flag } });
  const report = (q: string, k = key) => h.call("GET", base + "/reports?" + q, { key: k });
  const send = (data: unknown, cookie = "", path = "measure", headers = {}) => {
    const body = JSON.stringify(data);
    return fetchHost(h, host, "/__ap/" + path, {
      method: "POST",
      body,
      headers: { origin: "https://" + host, "content-type": "application/json", "content-length": String(body.length), cookie, ...headers },
    });
  };
  const file = (await fetchHost(h, host)).text.match(/data-file="([^"]+)"/)?.[1];
  const common = { session: crypto.randomUUID(), browser: crypto.randomUUID(), version: 1, view: crypto.randomUUID() };
  return {
    h,
    enable,
    send,
    report,
    view: { ...common, kind: "view", file, viewport: "Small", source: "Direct" },
    click: { ...common, kind: "click", target: "Link #1", id: crypto.randomUUID() },
  };
}
it("limits collection, counts clicked views once and paginates reports", async () => {
  const { h, enable, send, report, view, click } = await fixture();
  expect((await send(view)).status).toBe(403);
  expect((await enable(true)).status).toBe(200);
  const html = (await fetchHost(h, host)).text;
  expect(html).toContain("measure.js");
  view.file = html.match(/data-file="([^"]+)"/)?.[1];
  expect(view.file).toBeTruthy();
  expect((await fetchHost(h, host, "/", { headers: { dnt: "1" } })).text).not.toContain("measure.js");
  expect((await send(view, "", "measure", { "sec-gpc": "1" })).status).toBe(403);
  expect((await send({ ...view, foo: "secret" })).status).toBe(400);
  for (const data of [click, view, view, click, click, { ...click, id: crypto.randomUUID() }, { ...view, view: crypto.randomUUID() }]) {
    expect((await send(data)).status).toBe(204);
  }
  const total = await report("group=total");
  expect(total.data).toMatchObject({
    enabled: true,
    items: [{ sessions: 1, views: 2, clicks: 2, clickedViews: 1, clickRate: 50, signInRate: null }],
  });
  expect((await report("group=target")).data.items[0].label).toContain("index.html");
  expect((await report("group=page")).data.items[0].views).toBe(2);
  const first = (await report("group=timeline&limit=1")).data;
  expect(first.items).toHaveLength(1);
  const cursor = first.nextCursor;
  expect(cursor).toBeTruthy();
  expect((await report("group=day&cursor=" + cursor)).status).toBe(400);
  expect((await report("group=timeline&cursor=" + cursor)).data.items).toHaveLength(3);
  expect((await report("group=site&limit=101")).status).toBe(400);
  expect((await report("group=city")).data.items).toHaveLength(0);
  expect((await report("group=country&visitor=test@example.org")).status).toBe(400);
  expect((await report("group=day&days=90")).data.days).toBe(90);
  expect((await report("group=target&session=bogus")).status).toBe(400);
  expect([403, 404]).toContain((await report("group=total", (await h.user()).key)).status);
  await enable(false);
  expect((await send(view)).status).toBe(403);
});
it("separates fresh sign-ins, verified views and reusing a session", async () => {
  const { h, enable, send, report, view } = await fixture("gated");
  await enable(true);
  const email = "client@example.com";
  expect((await send({ email }, "", "gate/send-code")).status).toBe(200);
  const code = /\b(\d{6})\b/.exec(h.sent.at(-1)!.subject)![1]!;
  const signed = await send({ email, code }, "", "gate/verify-code");
  const cookie = signed.headers.get("set-cookie")!.split(";")[0]!;
  expect((await report("group=auth")).data.items[0]).toMatchObject({ attempts: 1, successes: 1, withoutView: 1 });
  expect((await send(view, cookie)).status).toBe(204);
  await send({ ...view, view: crypto.randomUUID() }, cookie);
  expect((await report("group=visitor&days=90")).data).toMatchObject({
    days: 30,
    items: [{ key: email, attempts: 1, successes: 1, signInRate: 100, verifiedViews: 2, withoutView: 0 }],
  });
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
  ])
    expect((await report("group=" + g)).status, g).toBe(200);
});
