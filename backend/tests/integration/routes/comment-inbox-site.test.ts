import { expect, it } from "vitest";

import { comments } from "../../../db/schema";
import { commentsFixture } from "../../support/comments-fixture";
import type { Harness } from "../../support/harness";
import { mcp, rpc } from "../../support/mcp";
import { required } from "../../support/required";

const MORE_PAGES = 50;

/** Give one page a comment that is newer than the others. */
async function addComment(harness: Harness, siteId: string, at: number): Promise<void> {
  await harness.db.insert(comments).values({
    id: `cm_${siteId}`,
    siteId,
    authorEmail: "someone@acme.com",
    body: "Newer",
    createdAt: new Date(at),
  });
}

it("returns one page's threads, also outside the 50 most recent pages", async () => {
  const { harness, ws, site, owner, page, say } = await commentsFixture("all");
  const { key } = owner;
  const inbox = `/api/workspaces/${ws.id}/comments`;
  const { id } = await say(key, { body: "The oldest" });
  const now = Date.now();
  for (let index = 1; index <= MORE_PAGES; index++) {
    const other = await page(key, { name: `Page number ${index}` });
    await addComment(harness, other.id, now + index * 1000);
  }
  const all = (await harness.get(inbox, { key })).field("groups");
  expect(all).toHaveLength(MORE_PAGES);
  expect(all.map((group) => group.page.id)).not.toContain(site.id);

  const one = await harness.get(`${inbox}?site=${site.id}`, { key });
  expect(one.field("groups").map((group) => group.page.id)).toEqual([site.id]);
  expect(one.field("groups")[0]?.threads.map((thread) => thread.id)).toEqual([id]);
  expect(one.data).toMatchObject({ stats: { open: 1, internal: 0, resolved: 0 } });
});

it("returns an archived page's threads only when it is asked for", async () => {
  const { harness, ws, site, owner, mia, say } = await commentsFixture("all");
  const inbox = `/api/workspaces/${ws.id}/comments`;
  await say(owner.key, { body: "Before the archive" });
  const archived = await harness.post(`/api/sites/${site.id}/archive`, { key: owner.key });
  expect(archived.status).toBe(200);

  expect((await harness.get(inbox, { key: owner.key })).field("groups")).toEqual([]);
  const one = await harness.get(`${inbox}?site=${site.id}`, { key: owner.key });
  expect(one.field("groups")[0]?.threads.map((t) => t.body)).toEqual(["Before the archive"]);
  // Only people who can edit an archived page can open it.
  expect((await harness.get(`${inbox}?site=${site.id}`, { key: mia.key })).status).toBe(404);
});

it("keeps hidden threads hidden and applies the other filters", async () => {
  const { harness, ws, site, owner, mia, sam, say } = await commentsFixture("own");
  const inbox = `/api/workspaces/${ws.id}/comments?site=${site.id}`;
  await say(owner.key, { body: "Margin is 40%", internal: true });
  await say(sam.key, { body: "Only for the team" });
  const { id } = await say(owner.key, { body: "For everyone" });

  const member = await harness.get(inbox, { key: mia.key });
  expect(member.field("groups")[0]?.threads.map((thread) => thread.id)).toEqual([id]);
  expect(member.data).toMatchObject({
    stats: { open: 1, internal: 0, resolved: 0 },
    groups: [{ open: 1, total: 1 }],
  });
  const internal = await harness.get(`${inbox}&filter=internal`, { key: owner.key });
  expect(required(internal.field("groups")[0]).threads).toHaveLength(1);
  const mine = await harness.get(`${inbox}&mine=true`, { key: mia.key });
  expect(mine.field("groups")).toEqual([]);
});

it("answers 404 for a page that is missing, elsewhere or closed to the caller", async () => {
  const { harness, ws, owner, mia, page } = await commentsFixture("all");
  const inbox = `/api/workspaces/${ws.id}/comments`;
  const closed = await page(owner.key, { name: "Closed", accessLevel: "private" });
  const created = await harness.post("/api/workspaces", {
    key: owner.key,
    json: { name: "Second" },
  });
  const json = { workspaceId: created.field("workspace").id, name: "Elsewhere" };
  const elsewhere = (await harness.post("/api/sites", { key: owner.key, json })).field("site");

  const attempts = [
    { key: owner.key, site: "st_missing" },
    { key: owner.key, site: elsewhere.id },
    { key: mia.key, site: closed.id },
  ];
  for (const { key, site } of attempts) {
    const res = await harness.get(`${inbox}?site=${site}`, { key });
    expect(res.status, site).toBe(404);
    expect(res.field("error").message).toBe("No such page");
  }
});

it("takes the page as an argument of the MCP tool", async () => {
  const { harness, ws, owner, site, page, say } = await commentsFixture("all");
  await say(owner.key, { body: "On the survey" });
  const other = await page(owner.key, { name: "Other" });
  await addComment(harness, other.id, Date.now());
  const call = { name: "list_workspace_comments", arguments: { ws: ws.id, site: site.id } };
  const text = JSON.stringify((await mcp(harness, rpc("tools/call", call), owner.key)).data);
  expect(text).toContain("On the survey");
  expect(text).not.toContain("Newer");
});
