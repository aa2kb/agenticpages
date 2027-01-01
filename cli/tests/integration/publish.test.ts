import { it, expect } from "vitest";

import { fetchHost } from "../../../backend/tests/support/testkit";
import { cliFixture } from "../support/cli-fixture";
import { output } from "../support/cli-output";
import { writeSiteFolder } from "../support/write-site-folder";

it("publishes without activating and stops another user from publishing to the site", async () => {
  const { server, cli } = await cliFixture();
  const owner = await server.user();
  const outsider = await server.user();
  const dir = await writeSiteFolder({ "index.html": "hi" });
  const response = (
    await cli(["publish", dir, "--subdomain", "quiet", "--no-activate", "--json"], {
      key: owner.key,
    })
  ).json(output.publish);
  expect(response.activated).toBe(false);
  expect((await fetchHost(server, "quiet.agenticpages.test", { path: "/" })).status).not.toBe(200);
  const denied = await cli(["publish", dir, "--site", response.site.id], { key: outsider.key });
  expect(denied.code).toBe(4);
  expect(denied.stderr).toMatch(/No such site/);
});

it("creates the site from --site the first time, then updates it, and never creates from an id", async () => {
  const { server, cli } = await cliFixture();
  const { key } = await server.user();
  const dir = await writeSiteFolder({ "index.html": "<p>one</p>" });
  const first = (await cli(["publish", dir, "--site", "my-site", "--json"], { key })).json(
    output.publish,
  );
  expect(first).toMatchObject({
    created: true,
    version: { version: 1 },
  });
  expect(first.url).toContain("my-site.agenticpages.test");
  const again = (await cli(["publish", dir, "--site", "my-site", "--json"], { key })).json(
    output.publish,
  );
  expect(again).toMatchObject({
    created: false,
    version: { version: 2 },
    uploaded: 0,
    reused: 1,
  });
  expect(again.site.id).toBe(first.site.id);
  expect((await cli(["publish", dir, "--site", "st_doesnotexist0000"], { key })).code).toBe(4);
  expect(
    (await cli(["publish", dir, "--site", "my-site", "--subdomain", "x-y-z"], { key })).code,
  ).toBe(2);
  // Someone else's address is not taken over.
  const other = await server.user();
  const taken = await cli(["publish", dir, "--site", "my-site"], { key: other.key });
  expect(taken.code).toBe(1);
  expect(taken.stderr).toContain("(name_taken)");
});

it("updates your site when --name or --subdomain is run again, but never someone else's", async () => {
  const { server, cli } = await cliFixture();
  const { key } = await server.user();
  const dir = await writeSiteFolder({ "index.html": "<p>one</p>" });
  const first = (await cli(["publish", dir, "--name", "again-site", "--json"], { key })).json(
    output.publish,
  );
  expect(first).toMatchObject({ created: true, version: { version: 1 } });
  const again = (await cli(["publish", dir, "--name", "again-site", "--json"], { key })).json(
    output.publish,
  );
  expect(again).toMatchObject({ created: false, version: { version: 2 } });
  expect(again.site.id).toBe(first.site.id);
  const sub = (
    await cli(
      [
        "publish",
        dir,
        "--subdomain",
        new URL(first.site.url).hostname.split(".")[0] ?? "",
        "--json",
      ],
      { key },
    )
  ).json(output.publish);
  expect(sub.site.id).toBe(first.site.id);
  const other = await server.user();
  const taken = await cli(["publish", dir, "--name", "again-site"], { key: other.key });
  expect(taken.code).toBe(1);
  expect(taken.stderr).toContain("(name_taken)");
});

it("prints human tables by default and JSON with --json", async () => {
  const { server, cli } = await cliFixture();
  const { key } = await server.user();
  await cli(["sites", "create", "Table", "--subdomain", "table"], { key });
  const human = await cli(["sites", "list"], { key });
  expect(human.stdout).toMatch(/^ID\s+/m);
  expect(human.stdout).not.toContain("\u001B[");
  const json = await cli(["sites", "list", "--json"], { key });
  expect(Array.isArray(json.json(output.record).sites)).toBe(true);
});
