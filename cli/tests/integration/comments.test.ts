import { expect, it } from "vitest";

import { discussionReplies } from "../../src/replies/discussion";
import { cliFixture } from "../support/cli-fixture";
import { output } from "../support/cli-output";

it("shows the page version of a comment and of the live page", async () => {
  const { server, cli } = await cliFixture();
  const { key } = await server.user();
  const created = await cli(["sites", "create", "Survey", "--json"], { key });
  const { site } = created.json(output.site);
  const posted = await cli(["comments", "add", site.subdomain, "Nice", "--json"], { key });
  expect(posted.json(discussionReplies.threadDetail).thread.version).toBe(0);

  expect((await cli(["comments", "list", site.subdomain], { key })).stdout).toContain("v0");
  expect((await cli(["comments", "inbox"], { key })).stdout).toContain("v0");
  const opened = await cli(["pages", "open", site.subdomain], { key });
  expect(opened.stdout).toMatch(/live version:\s+0/u);
});
