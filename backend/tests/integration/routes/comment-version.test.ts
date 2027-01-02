import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { comments } from "../../../db/schema";
import { commentsFixture } from "../../support/comments-fixture";
import { required } from "../../support/required";

it("keeps the page version a comment was written on", async () => {
  const { harness, ws, site, owner, sam, say, threadsFor } = await commentsFixture("all");
  const { key } = owner;
  const base = `/api/sites/${site.id}`;
  const view = `/api/view/${site.subdomain}`;
  expect((await harness.get(view, { key: sam.key })).data).toMatchObject({ page: { version: 0 } });
  const first = await say(sam.key, { body: "Before the update" });
  expect(first.version).toBe(0);

  const file = { key, body: "<h1>Two</h1>", headers: { "content-type": "text/html" } };
  expect((await harness.post(`${base}/versions`, { key })).status).toBe(201);
  expect((await harness.put(`${base}/versions/1/files/index.html`, file)).status).toBe(200);
  expect((await say(sam.key, { body: "A draft is not live" })).version).toBe(0);
  const activate = { key, json: { version: 1 } };
  expect((await harness.put(`${base}/active-version`, activate)).status).toBe(200);
  expect((await harness.get(view, { key: sam.key })).data).toMatchObject({ page: { version: 1 } });

  // A later reply or edit does not move the thread to the new version.
  const answered = await say(owner.key, { body: "Updated", parentId: first.id });
  expect(answered.version).toBe(0);
  const replyId = required(answered.replies[0]).id;
  const [stored] = await harness.db.select().from(comments).where(eq(comments.id, replyId));
  expect(stored?.version).toBe(1);
  const edit = { key: sam.key, json: { body: "Before the last update" } };
  const edited = await harness.patch(`/api/comments/${first.id}`, edit);
  expect(edited.field("thread").version).toBe(0);

  expect((await say(sam.key, { body: "After the update" })).version).toBe(1);
  const versions = (await threadsFor(sam.key)).field("threads").map((t) => t.version);
  expect(versions.toSorted((a, b) => Number(a) - Number(b))).toEqual([0, 0, 1]);
  const inbox = await harness.get(`/api/workspaces/${ws.id}/comments`, { key });
  expect(inbox.field("groups")[0]?.threads).toHaveLength(3);
  expect(inbox.field("groups")[0]?.threads.every((t) => t.version !== null)).toBe(true);
});

it("shows no version for a comment from before versions were kept", async () => {
  const { harness, owner, say, threadsFor } = await commentsFixture("all");
  const { id } = await say(owner.key, { body: "An old one" });
  await harness.db.update(comments).set({ version: null }).where(eq(comments.id, id));
  expect(required((await threadsFor(owner.key)).field("threads")[0]).version).toBeNull();
});
