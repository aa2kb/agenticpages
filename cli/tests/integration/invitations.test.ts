import { it, expect } from "vitest";

import { cliFixture } from "../support/cli-fixture";
import { output } from "../support/cli-output";

it("changes comments independently, parses pasted emails, and enforces manager access", async () => {
  const { server, cli } = await cliFixture();
  const { key } = await server.user();
  const site = (
    await cli(["sites", "create", "Invites", "--access", "private", "--json"], { key })
  ).json(output.site).site;
  const changed = await cli(["sites", "access", site.id, "--no-comments", "--json"], { key });
  expect(changed.json(output.site).site).toMatchObject({
    commentsEnabled: false,
    accessLevel: "private",
  });
  const args = [
    "shares",
    "send",
    site.id,
    "a@example.org;b@example.org, a@example.org",
    "c@example.org",
    "--role",
    "view",
    "--json",
  ];
  expect((await cli(args, { key: (await server.user()).key })).code).not.toBe(0);
  const sent = (await cli(args, { key })).json(output.sent);
  expect(sent.results).toHaveLength(3);
  expect(sent.results[0]).toMatchObject({
    email: "a@example.org",
    status: "sent",
    share: { role: "view" },
  });
});
