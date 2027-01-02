import { expect, it } from "vitest";

import { required } from "../../support/required";
import { daysAgo, guest, visitorNumbers } from "../../support/visitor-numbers-fixture";

type Numbers = Awaited<ReturnType<typeof visitorNumbers>>;
type Example = Numbers & { one: string; two: string; three: string };

/** The approved example: 2 comments on the first page, 1 on the second, none on the third. */
async function example(): Promise<Example> {
  const numbers = await visitorNumbers();
  const { owner, page, comment, visit } = numbers;
  const made = ["One", "Two", "Three"].map(async (name) => (await page(owner.key, { name })).id);
  const [one = "", two = "", three = ""] = await Promise.all(made);
  await visit({ siteId: one, days: [3, 2] });
  await visit({ siteId: two, days: [5] });
  await visit({ siteId: three, days: [1] });
  await comment(
    { id: "cm_root", siteId: one, path: "/plan?tab=2", createdAt: daysAgo(4) },
    { id: "cm_team", siteId: one, authorEmail: "owner@acme.com", resolvedAt: daysAgo(1) },
    {
      id: "cm_reply",
      siteId: one,
      parentId: "cm_team",
      authorEmail: "Ana@Client.test",
      createdAt: daysAgo(2),
    },
    { id: "cm_two", siteId: two, createdAt: daysAgo(3) },
  );
  // None of these count: an internal note, a reply to one, deleted texts and a reply that lost its thread.
  await comment(
    { id: "cm_note", siteId: three, internal: true },
    { id: "cm_hidden", siteId: three, parentId: "cm_note" },
    { id: "cm_deleted", siteId: one, deletedAt: new Date() },
    { id: "cm_gone", siteId: two, authorEmail: "owner@acme.com", deletedAt: new Date() },
    { id: "cm_orphan", siteId: two, parentId: "cm_gone" },
  );
  return { ...numbers, one, two, three };
}

it("counts the same comments in the list, per page, in the panel and in the comments list", async () => {
  const { list, panel, discussion, one, two, three } = await example();
  const expected = [
    { query: "", comments: 3, views: 4, pages: 3 },
    { query: `site=${one}`, comments: 2, views: 2, pages: 1 },
    { query: `site=${two}`, comments: 1, views: 1, pages: 1 },
    { query: `site=${three}`, comments: 0, views: 1, pages: 1 },
  ];
  for (const { query, ...numbers } of expected) {
    const { visitors, stats } = await list(query);
    expect(visitors, query).toHaveLength(1);
    expect(visitors[0], query).toMatchObject({ email: guest, ...numbers });
    expect(stats, query).toEqual({
      active: 1,
      invited: 0,
      views: numbers.views,
      pagesViewed: numbers.pages,
    });
    const profile = await panel(query);
    expect(profile.visitor, query).toEqual(visitors[0]);
    expect(profile.pages.reduce((sum, row) => sum + row.comments, 0)).toBe(numbers.comments);
    expect(profile.pages.reduce((sum, row) => sum + row.views, 0)).toBe(numbers.views);
    expect(profile.recentComments).toHaveLength(numbers.comments);
    const texts = await discussion(query);
    expect(texts.page.total, query).toBe(numbers.comments);
    expect(texts.comments, query).toHaveLength(numbers.comments);
  }
});

it("counts only the chosen page in the last visit and the pages of a visitor", async () => {
  const { list, one, two } = await example();
  const row = async (query: string): Promise<Awaited<ReturnType<typeof list>>["visitors"][0]> =>
    required((await list(query)).visitors[0]);
  const first = await row(`site=${one}`);
  const second = await row(`site=${two}`);
  expect(first.sites.map((site) => site.id)).toEqual([one]);
  expect(first.lastPage?.id).toBe(one);
  expect(required(first.lastSeenAt).slice(0, 10)).toBe(daysAgo(2).toISOString().slice(0, 10));
  expect(required(second.lastSeenAt).slice(0, 10)).toBe(daysAgo(3).toISOString().slice(0, 10));
});

it("lists the visitor's comments newest first, with the thread's state, path and link", async () => {
  const { discussion, one } = await example();
  const { comments, page } = await discussion();
  expect(page).toEqual({ total: 3, page: 1, limit: 20, pages: 1 });
  expect(comments.map((row) => row.id)).toEqual(["cm_reply", "cm_two", "cm_root"]);
  const [reply, , root] = comments;
  expect(reply).toMatchObject({
    threadId: "cm_team",
    parentId: "cm_team",
    page: { id: one, name: "One" },
    path: null,
    body: "Text of cm_reply",
    resolved: true,
  });
  expect(root).toMatchObject({
    threadId: "cm_root",
    parentId: null,
    path: "/plan?tab=2",
    resolved: false,
  });
  const opened = required(root);
  expect(opened.url).toBe(`${opened.page.viewerUrl}/plan?ap-thread=cm_root&tab=2`);
  const second = await discussion("page=2&limit=2");
  expect(second.page).toEqual({ total: 3, page: 2, limit: 2, pages: 2 });
  expect(second.comments.map((row) => row.id)).toEqual(["cm_root"]);
});

it("answers 404 for pages and people the admin cannot see here", async () => {
  const { h: harness, ws, get, mia, owner, outsider, one, comment } = await example();
  const person = `/visitors/${guest}`;
  const foreign = (
    await harness.post("/api/sites", { key: outsider.key, json: { name: "Else" } })
  ).field("site");
  const drives = await get("/drives", mia.key);
  const own = required(drives.field("drives").find((drive) => drive.personal));
  const hidden = (
    await harness.post("/api/sites", {
      key: mia.key,
      json: { workspaceId: ws.id, name: "Private", folderId: own.id },
    })
  ).field("site");
  await comment({ id: "cm_private", siteId: hidden.id });
  for (const site of ["st_unknown", foreign.id, hidden.id]) {
    for (const path of ["/visitors", person, `${person}/comments`]) {
      expect((await get(`${path}?site=${site}`)).status, `${path} ${site}`).toBe(404);
    }
  }
  for (const path of ["/visitors/mia@acme.com/comments", "/visitors/who@no.test/comments"]) {
    expect((await get(path)).status, path).toBe(404);
  }
  expect((await get(`${person}/comments`, mia.key)).status).toBe(403);
  expect((await get(`${person}/comments`, outsider.key)).status).toBe(404);
  expect((await get(`${person}/comments?site=${one}`, owner.key)).status).toBe(200);
});

it("names everyone who invited a visitor once, oldest first", async () => {
  const { page, owner, mia, share, list, one, two } = await example();
  const four = await page(owner.key, { name: "Four" });
  const invite = { email: guest };
  await share({ ...invite, id: "sh_c", siteId: four.id, invitedBy: owner.user.id });
  await share({
    ...invite,
    id: "sh_b",
    siteId: two,
    invitedBy: owner.user.id,
    createdAt: daysAgo(2),
  });
  await share({
    ...invite,
    id: "sh_a",
    siteId: one,
    invitedBy: mia.user.id,
    createdAt: daysAgo(9),
  });
  const source = async (query: string): Promise<unknown> =>
    (await list(query)).visitors.find((visitor) => visitor.email === guest)?.source;
  expect(await source("")).toEqual({
    type: "invited",
    by: "mia@acme.com",
    invitedBy: ["mia@acme.com", "owner@acme.com"],
  });
  expect(await source(`site=${two}`)).toMatchObject({ invitedBy: ["owner@acme.com"] });
});
