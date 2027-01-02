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

it("filters the inbox by page name or address", async () => {
  const { server, cli } = await cliFixture();
  const { key } = await server.user();
  for (const name of ["Survey", "Other"]) {
    const created = await cli(["sites", "create", name, "--json"], { key });
    const { site } = created.json(output.site);
    await cli(["comments", "add", site.subdomain, `About ${name}`], { key });
  }
  const inbox = await cli(["comments", "inbox", "--site", "Survey"], { key });
  expect(inbox.stdout).toContain("About Survey");
  expect(inbox.stdout).not.toContain("About Other");
  expect((await cli(["comments", "inbox", "--site", "nothing"], { key })).code).not.toBe(0);
});
