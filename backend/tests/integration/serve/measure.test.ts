import { it, expect } from "vitest";

import { createMeasurementFixture } from "../../support/measurement-fixture";
import { required } from "../../support/required";
import { fetchHost } from "../../support/testkit";

const host = "acme.agenticpages.test";
type Setup = Awaited<ReturnType<typeof createMeasurementFixture>>;
async function checkCollection({ h: harness, enable, send, view, click }: Setup): Promise<void> {
  expect((await send(view)).status).toBe(403);
  expect((await enable({ enabled: true })).status).toBe(200);
  const html = (await fetchHost(harness, host)).text;
  expect(html).toContain("measure.js");
  view.file = /data-file="([^"]+)"/.exec(html)?.[1];
  expect(view.file).toMatch(/.+/);
  expect((await fetchHost(harness, host, { path: "/", headers: { dnt: "1" } })).text).not.toContain(
    "measure.js",
  );
  expect((await send(view, "", { headers: { "sec-gpc": "1" } })).status).toBe(403);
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
}
async function collectMetrics({
  h: harness,
  directory,
  metric,
  site,
  dashboard,
}: Setup): Promise<void> {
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
  const results = await Promise.all(
    ["daily", "visits", "clicks", "clicked-views"].map((name) => metric(name)),
  );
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
  expect([403, 404]).toContain((await dashboard("", (await harness.user()).key)).status);
}
it("limits collection, counts clicked views once and paginates reports", async () => {
  const setup = await createMeasurementFixture();
  await checkCollection(setup);
  await collectMetrics(setup);
  const { report, h: harness, enable, send, view } = setup;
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
  expect(cursor).toMatch(/.+/);
  expect((await report(`group=day&cursor=${cursor}`)).status).toBe(400);
  expect((await report(`group=timeline&cursor=${cursor}`)).field("items")).toHaveLength(3);
  expect((await report("group=site&limit=101")).status).toBe(400);
  expect((await report("group=city")).field("items")).toHaveLength(0);
  expect((await report("group=country&visitor=test@example.org")).status).toBe(400);
  expect((await report("group=day&days=90")).field("days")).toBe(90);
  expect((await report("group=target&session=bogus")).status).toBe(400);
  expect([403, 404]).toContain((await report("group=total", (await harness.user()).key)).status);
  await enable({ enabled: false });
  expect((await send(view)).status).toBe(403);
});
