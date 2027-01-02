/** Comments and pages for agents: the same answers, permissions and hidden threads as the API. */
import { expect, it } from "vitest";
import { z } from "zod";

import { pageVisits } from "../../../db/schema";
import { toolOutput } from "../../agent/tool-output";
import { commentsFixture } from "../../support/comments-fixture";
import { callTool, mcp, rpc, withoutRequestId } from "../../support/mcp";
import { required } from "../../support/required";

const thread = z.object({
  thread: z.looseObject({ id: z.string(), resolved: z.boolean(), replies: z.array(z.unknown()) }),
});
const PIN = { x: 0.5, y: 120 };

it("adds, answers, lists, resolves and deletes comments like the API", async () => {
  const { harness, site, owner, sam, threadsFor } = await commentsFixture("own");
  const text = { body: "Is Q2 right?", path: "/summary", pin: PIN };
  const added = await callTool(
    harness,
    { name: "add_comment", args: { id: site.id, ...text } },
    sam.key,
  );
  expect(added.isError, JSON.stringify(added.data)).toBe(false);
  const { id } = thread.parse(added.data).thread;
  expect(added.data).toMatchObject({ thread: text });

  const reply = { id: site.subdomain, parentId: id, body: "Yes, checked." };
  const answered = await callTool(harness, { name: "add_comment", args: reply }, owner.key);
  expect(thread.parse(answered.data).thread.replies).toHaveLength(1);
  const listed = await callTool(
    harness,
    { name: "list_comments", args: { id: site.id, status: "open" } },
    owner.key,
  );
  expect(listed.data).toEqual((await threadsFor(owner.key)).data);

  for (const resolved of [true, false]) {
    const change = { name: "update_comment", args: { id, resolved } };
    const changed = await callTool(harness, change, owner.key);
    expect(thread.parse(changed.data).thread.resolved).toBe(resolved);
  }
  const removal = { name: "delete_comment", args: { id } };
  expect((await callTool(harness, removal, owner.key)).isError).toBe(false);
  expect((await threadsFor(owner.key)).field("threads")).toEqual([]);
});

it("hides other people's threads and internal notes from a reader's agent", async () => {
  const { harness, site, owner, sam, kim, say, threadsFor } = await commentsFixture("own");
  const hidden = [
    await say(kim.key, { body: "Only for the team" }),
    await say(owner.key, { body: "Internal", internal: true }),
  ];
  const listing = { name: "list_comments", args: { id: site.id } };
  const listed = await callTool(harness, listing, sam.key);
  expect(listed.data).toEqual((await threadsFor(sam.key)).data);
  expect(listed.data).toMatchObject({ threads: [], visibility: "own" });
  const note = { name: "add_comment", args: { id: site.id, body: "Note", internal: true } };
  expect((await callTool(harness, note, sam.key)).data).toMatchObject({
    error: { code: "forbidden" },
  });
  for (const { id } of hidden) {
    for (const name of ["update_comment", "delete_comment"]) {
      const args = { id, ...(name === "update_comment" && { resolved: true }) };
      const refused = await callTool(harness, { name, args }, sam.key);
      const missing = await callTool(
        harness,
        { name, args: { ...args, id: "cm_missing000000" } },
        sam.key,
      );
      expect(refused.isError).toBe(true);
      expect(withoutRequestId(refused.data)).toEqual(withoutRequestId(missing.data));
    }
  }
});

it("opens a page with the caller's role and never counts a view", async () => {
  const { harness, site, sam } = await commentsFixture("own");
  const opened = await callTool(
    harness,
    { name: "view_page", args: { label: site.subdomain } },
    sam.key,
  );
  expect(opened.data).toMatchObject({ access: "allow", role: "comment", page: { id: site.id } });
  expect(await harness.db.select().from(pageVisits)).toEqual([]);
  const missing = await callTool(harness, { name: "view_page", args: { label: "none" } }, sam.key);
  expect(missing.data).toMatchObject({ error: { code: "not_found" } });
});

it("lists the domains and the reserved names", async () => {
  const { harness, sam } = await commentsFixture("own");
  const tools = {
    list_available_domains: "/api/sites/available-domains",
    list_reserved_subdomains: "/api/sites/reserved-subdomains",
  };
  for (const [name, path] of Object.entries(tools)) {
    const { data } = await callTool(harness, { name, args: {} }, sam.key);
    expect(data).toEqual((await harness.get(path)).data);
  }
});

it("marks the tools that only read and the one that deletes", async () => {
  const { harness } = await commentsFixture("own");
  const { tools } = toolOutput.tools.parse((await mcp(harness, rpc("tools/list"))).data).result;
  const hints = (name: string): unknown => required(tools.find((t) => t.name === name)).annotations;
  for (const name of ["list_comments", "view_page", "list_available_domains"]) {
    expect(hints(name), name).toMatchObject({ readOnlyHint: true });
  }
  expect(hints("add_comment")).toMatchObject({ readOnlyHint: false });
  expect(hints("delete_comment")).toMatchObject({ readOnlyHint: false, destructiveHint: true });
});
