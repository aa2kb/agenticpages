import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { comments, sites } from "../../../db/schema";
import { commentsFixture } from "../../support/comments-fixture";
import { createInvitationsFixture } from "../../support/invitations-fixture";
import { required } from "../../support/required";

type Setup = Awaited<ReturnType<typeof commentsFixture>>;
type Counts = { openComments: number; commentCount: number };

/** The numbers that follow from the threads one person gets. */
async function listed({ threadsFor }: Setup, key?: string): Promise<Counts> {
  const threads = (await threadsFor(key)).field("threads");
  return {
    openComments: threads.filter((thread) => !thread.resolved).length,
    commentCount: threads.reduce((sum, thread) => sum + 1 + thread.replies.length, 0),
  };
}

/** The badge on the page itself. */
async function badge({ harness, site }: Setup, key?: string): Promise<number> {
  return (await harness.get(`/api/view/${site.subdomain}?track=false`, { key })).field("comments")
    .count;
}

/** The numbers of the same page in the two Pages lists. */
async function directory({ harness, ws, site }: Setup, key: string): Promise<Counts[]> {
  const base = `/api/workspaces/${ws.id}/pages`;
  const rows = (await harness.get(`${base}?view=sites`, { key })).field("pages");
  const metric = await harness.get(`${base}/metrics/open-comments?ids=${site.id}`, { key });
  return [rows, metric.field("items")].map((items) => {
    const row = required(items.find((item) => item.id === site.id));
    return { openComments: Number(row.openComments), commentCount: Number(row.commentCount) };
  });
}

/** Threads and replies from everyone, an internal note and a resolved thread. */
async function discuss({ harness, owner, mia, sam, kim, say }: Setup): Promise<void> {
  const { id } = await say(owner.key, { body: "Ours" });
  for (const person of [kim, sam, mia]) await say(person.key, { body: "Reply", parentId: id });
  const note = await say(owner.key, { body: "Internal", internal: true });
  await say(owner.key, { body: "Also internal", parentId: note.id });
  const theirs = await say(sam.key, { body: "Sam's" });
  await say(owner.key, { body: "Answer", parentId: theirs.id });
  const done = await say(kim.key, { body: "Kim's" });
  await harness.patch(`/api/comments/${done.id}`, { key: owner.key, json: { resolved: true } });
  await say(mia.key, { body: "Mia's" });
}

it.each(["own", "all"] as const)("counts what each person sees (%s)", async (visibility) => {
  const setup = await commentsFixture(visibility);
  await discuss(setup);
  const { owner, mia, sam, kim } = setup;
  for (const person of [owner, mia, sam, kim]) {
    expect(await badge(setup, person.key)).toBe((await listed(setup, person.key)).openComments);
  }
  for (const person of [owner, mia]) {
    const counts = await listed(setup, person.key);
    expect(await directory(setup, person.key)).toEqual([counts, counts]);
  }
  expect((await listed(setup, owner.key)).commentCount).toBe(10);
  expect(await listed(setup, mia.key)).toEqual(
    visibility === "own"
      ? { openComments: 2, commentCount: 3 }
      : { openComments: 3, commentCount: 8 },
  );
});

it("counts the same comments for anonymous visitors", async () => {
  const setup = await commentsFixture("own");
  await discuss(setup);
  const { harness, site, owner } = setup;
  const path = `/api/sites/${site.id}/access`;
  await harness.patch(path, { key: owner.key, json: { accessLevel: "public" } });
  expect(await listed(setup)).toEqual({ openComments: 2, commentCount: 3 });
  expect(await badge(setup)).toBe(2);
});

it("counts nothing while comments are off for the page", async () => {
  const setup = await commentsFixture("all");
  await discuss(setup);
  const { harness, site, owner } = setup;
  const path = `/api/sites/${site.id}/access`;
  await harness.patch(path, { key: owner.key, json: { commentsEnabled: false } });
  const none = { openComments: 0, commentCount: 0 };
  expect(await listed(setup, owner.key)).toEqual(none);
  expect(await directory(setup, owner.key)).toEqual([none, none]);
  expect(await badge(setup, owner.key)).toBe(0);
});

it("gives a reader with a page link no comments of the account behind the address", async () => {
  const { h: harness, key, site, base, send, enter } = await createInvitationsFixture();
  const account = await harness.user("guest@example.org");
  await send();
  await harness.patch(`${base}/access`, { key, json: { commentVisibility: "own" } });
  const json = { body: "From my account" };
  expect((await harness.post(`${base}/comments`, { key: account.key, json })).status).toBe(201);
  const headers = await enter();
  const view = await harness.get(`/api/view/${site.subdomain}?track=false`, { headers });
  const list = await harness.get(`${base}/comments`, { headers });
  expect(list.field("threads")).toEqual([]);
  expect(view.field("comments").count).toBe(0);
});

it("applies each page's own team in the inbox", async () => {
  const setup = await commentsFixture("own");
  const { harness, ws, site, owner, mia, sam, page, say, threadsFor } = setup;
  const other = await page(owner.key, { name: "Sam's page", accessLevel: "workspace" });
  await harness.db.update(sites).set({ ownerId: sam.user.id }).where(eq(sites.id, other.id));
  await say(sam.key, { body: "For the team of this page" });
  await say(owner.key, { body: "Hello" });
  expect((await threadsFor(mia.key)).field("threads").map((t) => t.body)).toEqual(["Hello"]);
  const inbox = await harness.get(`/api/workspaces/${ws.id}/comments?filter=all`, { key: mia.key });
  const group = required(inbox.field("groups").find((g) => g.page.id === site.id));
  expect(group).toMatchObject({ open: 1, total: 1, threads: [{ body: "Hello" }] });
});

it("orders the inbox by the newest comment the person can see", async () => {
  const { harness, ws, site, owner, mia, sam, page, say } = await commentsFixture("own");
  const other = await page(owner.key, { name: "Other", accessLevel: "workspace" });
  const insertComment = async (siteId: string, body: string, at: number): Promise<void> => {
    await harness.db.insert(comments).values({
      id: `cm_${at}`,
      siteId,
      authorEmail: owner.user.email,
      body,
      createdAt: new Date(at),
    });
  };
  await insertComment(site.id, "Older", 1000);
  await insertComment(other.id, "Newer", 2000);
  await say(sam.key, { body: "Only for the team" });
  const order = async (key: string): Promise<string[]> => {
    const inbox = await harness.get(`/api/workspaces/${ws.id}/comments`, { key });
    return inbox.field("groups").map((group) => group.page.id);
  };
  expect(await order(owner.key)).toEqual([site.id, other.id]);
  expect(await order(mia.key)).toEqual([other.id, site.id]);
});
