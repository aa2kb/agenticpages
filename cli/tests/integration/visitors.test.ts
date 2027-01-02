import assert from "node:assert/strict";

import { expect, it } from "vitest";

import { comments } from "../../../backend/db/schema";
import { analyticsReplies } from "../../src/replies/analytics";
import { discussionReplies } from "../../src/replies/discussion";
import type { RunCommand } from "../support/cli-fixture";
import { cliFixture } from "../support/cli-fixture";
import { output } from "../support/cli-output";

const email = "ana@client.test";
type Discussion = {
  key: string;
  site: string;
  other: string;
  run: (...argv: string[]) => ReturnType<RunCommand>;
};

/** An invited visitor with one comment and a reply on one page, an internal note, and nothing on the other page. */
async function discussion(): Promise<Discussion> {
  const { server, cli } = await cliFixture();
  const { key } = await server.user("owner@team.test");
  const workspace: unknown = (
    await server.call("POST", "/api/workspaces", { key, json: { name: "Studio" } })
  ).data;
  assert.ok(output.workspace(workspace));
  const workspaceId = workspace.workspace.id;
  const createPage = async (name: string): Promise<string> => {
    const made: unknown = (
      await server.call("POST", "/api/sites", { key, json: { name, workspaceId } })
    ).data;
    assert.ok(output.site(made));
    await server.call("POST", `/api/sites/${made.site.id}/shares`, {
      key,
      json: { email, notify: false },
    });
    return made.site.id;
  };
  const site = await createPage("Proposal");
  const other = await createPage("Budget");
  const row = { siteId: site, authorEmail: email };
  await server.db.insert(comments).values([
    { ...row, id: "cm_root", body: "Please check", path: "/plan", createdAt: new Date(1e12) },
    { ...row, id: "cm_reply", body: "Thank you", parentId: "cm_root" },
    { ...row, id: "cm_note", body: "Secret", internal: true },
  ]);
  const runHere = async (...argv: string[]): ReturnType<RunCommand> =>
    cli([...argv, "--workspace", workspaceId], { key });
  return { key, site, other, run: runHere };
}

it("lists a visitor's comments with paging and the page filter", async () => {
  const { run, site, other } = await discussion();
  const command = ["visitors", "comments", email];
  const all = await run(...command, "--json");
  expect(all.code, all.stderr).toBe(0);
  const reply = all.json(discussionReplies.visitorsComments);
  expect(reply.comments.map((comment) => comment.id)).toEqual(["cm_reply", "cm_root"]);
  const text = (await run(...command, "--site", site, "--limit", "1", "--page", "2")).stdout;
  expect(text).toContain("Comment on Proposal /plan, open");
  expect(text).toContain("ap-thread=cm_root");
  expect(text).toContain("Page 2 of 2");
  expect((await run(...command, "--site", other)).stdout).toContain("No comments yet.");
  expect((await run(...command, "--site", "st_none")).code).not.toBe(0);
});

it("filters visitors by page and names who invited them", async () => {
  const { run, site, other } = await discussion();
  for (const [id, count] of [
    [site, 2],
    [other, 0],
  ] as const) {
    const list = (await run("visitors", "list", "--site", id, "--json")).json(
      discussionReplies.visitorsList,
    );
    expect(list.visitors).toMatchObject([{ email, comments: count }]);
    const one = (await run("visitors", "get", email, "--site", id, "--json")).json(
      discussionReplies.visitorsGet,
    );
    expect(one.visitor).toEqual(list.visitors[0]);
    expect(one.pages).toHaveLength(1);
  }
  const shown = (await run("visitors", "get", email)).stdout;
  expect(shown).toContain("Invited by owner@team.test");
});

it("shows replies, new and repeat readers and comments by folder", async () => {
  const { run } = await discussion();
  const json = await run("analytics", "workspace", "--json");
  expect(json.json(analyticsReplies.analyticsWorkspace)).toMatchObject({
    analyticsEnabled: true,
    totals: { comments: 1, replies: 1, newReaders: 0, repeatReaders: 0 },
  });
  const text = (await run("analytics", "workspace")).stdout;
  expect(text).toContain("newReaders");
  expect(text).toContain("Comments by folder");
  expect((await run("analytics", "workspace", "--folder", "fd_none")).code).not.toBe(0);
});
