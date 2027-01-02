import { expect, it } from "vitest";

import { cliFixture } from "../support/cli-fixture";
import { output } from "../support/cli-output";

it("prints shortened addresses for a reader, and full ones for the page's owner", async () => {
  const { server, cli } = await cliFixture();
  const owner = await server.user("owner@acme.com");
  const sam = await server.user("sam@other.com");
  const kim = await server.user("kim@client.com");
  const created = await cli(["sites", "create", "Survey", "--json"], { key: owner.key });
  const { id, subdomain } = created.json(output.site).site;
  const access = { key: owner.key, json: { accessLevel: "public", commentVisibility: "all" } };
  expect((await server.patch(`/api/sites/${id}/access`, access)).status).toBe(200);
  for (const { key } of [sam, kim]) {
    const posted = await cli(["comments", "add", subdomain, "Nice"], { key });
    expect(posted.code, posted.stderr).toBe(0);
  }

  const printed = async (key: string): Promise<string> => {
    const commands = [
      ["comments", "list", subdomain, "--json"],
      ["pages", "open", subdomain, "--json"],
      ["comments", "list", subdomain],
      ["pages", "open", subdomain],
    ];
    const runs = await Promise.all(commands.map(async (argv) => cli(argv, { key })));
    for (const { code, stderr } of runs) expect(code, stderr).toBe(0);
    return runs.map(({ stdout }) => stdout).join("\n");
  };
  const seenBySam = await printed(sam.key);
  expect(seenBySam).toContain("sam@other.com");
  for (const email of ["kim@client.com", "owner@acme.com"]) expect(seenBySam).not.toContain(email);
  const seenByOwner = await printed(owner.key);
  for (const email of ["sam@other.com", "kim@client.com", "owner@acme.com"]) {
    expect(seenByOwner).toContain(email);
  }
});
