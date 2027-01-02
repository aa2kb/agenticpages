import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { folders, sites, viewerActivity } from "../../../db/schema";
import { daysAgo, visitorNumbers } from "../../support/visitor-numbers-fixture";

type Numbers = Awaited<ReturnType<typeof visitorNumbers>>;
type Example = Numbers & { drive: string; folder: string; top: string; nested: string };

/** One page in a shared drive, one in a folder of that drive and one without a folder. */
async function example(): Promise<Example> {
  const numbers = await visitorNumbers();
  const { h: harness, ws, owner, page, comment, visit } = numbers;
  const shared = { workspaceId: ws.id, ownerId: owner.user.id };
  await harness.db.insert(folders).values([
    { ...shared, id: "dr_sales", name: "Sales", kind: "drive" },
    { ...shared, id: "fd_offers", name: "Offers", parentId: "dr_sales" },
  ]);
  const top = (await page(owner.key, { name: "Top", folderId: "dr_sales" })).id;
  const nested = (await page(owner.key, { name: "Nested", folderId: "fd_offers" })).id;
  const loose = (await page(owner.key, { name: "Loose" })).id;
  await harness.db.update(sites).set({ folderId: null }).where(eq(sites.id, loose));
  // Ana came back after 20 days, Ben came once 60 days ago, Cleo is new this week.
  await visit({ siteId: top, days: [2, 20] });
  await visit({ siteId: nested, email: "ben@client.test", days: [60] });
  await visit({ siteId: nested, email: "cleo@client.test", days: [1, 3] });
  await visit({ siteId: top, email: "mia@acme.com", days: [1] });
  await comment(
    { id: "cm_a", siteId: top, createdAt: daysAgo(2) },
    { id: "cm_a1", siteId: top, parentId: "cm_a", authorEmail: "mia@acme.com" },
    { id: "cm_b", siteId: nested, createdAt: daysAgo(20), resolvedAt: daysAgo(1) },
    { id: "cm_b1", siteId: nested, parentId: "cm_b", createdAt: daysAgo(3) },
    { id: "cm_c", siteId: loose, createdAt: daysAgo(60) },
    { id: "cm_note", siteId: top, internal: true },
    { id: "cm_note1", siteId: top, parentId: "cm_note" },
    { id: "cm_gone", siteId: top, deletedAt: new Date() },
  );
  return { ...numbers, drive: "dr_sales", folder: "fd_offers", top, nested };
}

it("counts new and repeat readers, comments and replies in three periods", async () => {
  const { analytics } = await example();
  const expected = [
    { days: 7, guests: 2, newReaders: 1, repeatReaders: 1, comments: 3, replies: 2 },
    { days: 30, guests: 2, newReaders: 2, repeatReaders: 0, comments: 4, replies: 2 },
    { days: 90, guests: 3, newReaders: 3, repeatReaders: 0, comments: 5, replies: 2 },
  ];
  for (const { days, guests, ...totals } of expected) {
    const report = await analytics(`days=${days}`);
    expect(report.analyticsEnabled).toBe(true);
    expect(report.totals, `${days} days`).toMatchObject(totals);
    expect(report.readerMix, `${days} days`).toMatchObject({ guests, team: 1 });
  }
});

it("groups the comments by the page's folder, without internal notes", async () => {
  const { analytics } = await example();
  const sales = { id: "dr_sales", name: "Sales", kind: "drive" };
  const offers = { id: "fd_offers", name: "Offers", kind: "folder" };
  const top = { folder: sales, threads: 1, replies: 1, open: 1, resolved: 0 };
  const week = await analytics("days=7");
  expect(week.commentsByFolder).toEqual([
    top,
    { folder: offers, threads: 0, replies: 1, open: 0, resolved: 0 },
  ]);
  const nested = { folder: offers, threads: 1, replies: 1, open: 0, resolved: 1 };
  expect((await analytics("days=30")).commentsByFolder).toEqual([nested, top]);
  const quarter = await analytics("days=90");
  expect(quarter.commentsByFolder).toEqual([
    nested,
    top,
    { folder: null, threads: 1, replies: 0, open: 1, resolved: 0 },
  ]);
  for (const report of [week, quarter]) {
    const sum = report.commentsByFolder.reduce((n, row) => n + row.threads + row.replies, 0);
    expect(sum).toBe(report.totals.comments);
  }
  expect(
    quarter.commentsByPage.map(({ page, open, resolved }) => [page.name, open + resolved]),
  ).toHaveLength(3);
});

it("includes subfolders in the folder filter and hides folders the admin cannot open", async () => {
  const { h: harness, analytics, get, comment, page, mia, top, nested } = await example();
  const all = await analytics("days=30&folder=dr_sales");
  expect(all.totals).toMatchObject({ pages: 2, comments: 4, replies: 2, views: 5 });
  expect(all.topPages.map((row) => row.page.id).toSorted()).toEqual([top, nested].toSorted());
  const one = await analytics("days=30&folder=fd_offers");
  expect(one.totals).toMatchObject({ pages: 1, comments: 2, replies: 1, newReaders: 1 });
  const hidden = await page(mia.key, { name: "Mine" });
  const [row] = await harness.db.select().from(sites).where(eq(sites.id, hidden.id));
  const personal = row?.folderId ?? "";
  await comment({ id: "cm_private", siteId: hidden.id });
  const report = await analytics("days=7");
  expect(report.totals.comments).toBe(3);
  expect(report.commentsByFolder.map((entry) => entry.folder?.id)).not.toContain(personal);
  for (const folder of ["fd_unknown", personal]) {
    expect((await get(`/analytics?folder=${folder}`)).status, folder).toBe(404);
  }
});

it("calls a reader repeat when the first visit was on another page or while analytics was off", async () => {
  const { h: harness, analytics, page, owner, mia, visit, ws } = await example();
  const other = await page(owner.key, { name: "Other" });
  const dana = "dana@client.test";
  await visit({ siteId: other.id, email: dana, days: [1] });
  const fresh = await analytics("days=7");
  expect(fresh.totals).toMatchObject({ newReaders: 2, repeatReaders: 1 });
  // A visit to somebody's private page is not the admin's to know.
  const hidden = await page(mia.key, { name: "Mine" });
  await visit({ siteId: hidden.id, email: dana, days: [40] });
  expect((await analytics("days=7")).totals).toMatchObject({ newReaders: 2, repeatReaders: 1 });
  await harness.db
    .insert(viewerActivity)
    .values({ id: "va_dana", email: dana, siteId: other.id, verifiedAt: daysAgo(40) });
  expect((await analytics("days=7")).totals).toMatchObject({ newReaders: 1, repeatReaders: 2 });
  await harness.patch(`/api/workspaces/${ws.id}`, {
    key: owner.key,
    json: { analyticsEnabled: false },
  });
  expect((await analytics("days=7")).analyticsEnabled).toBe(false);
});
