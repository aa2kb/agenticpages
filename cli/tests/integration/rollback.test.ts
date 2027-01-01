import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { it, expect } from "vitest";

import { fetchHost } from "../../../backend/tests/support/testkit";
import { cliFixture } from "../support/cli-fixture";
import { output } from "../support/cli-output";
import { writeSiteFolder } from "../support/write-site-folder";

it("publishes a folder in one step, reuses unchanged files and rolls back", async () => {
  const { server, cli } = await cliFixture();
  const { key } = await server.user();
  const dir = await largeSite();
  const first = await cli(
    ["publish", dir, "--subdomain", "launch", "--access", "public", "--json"],
    { key },
  );
  expect(first.code).toBe(0);
  const r1 = first.json(output.publish);
  expect(r1).toMatchObject({
    created: true,
    version: { version: 1 },
    files: 121,
    uploaded: 121,
    reused: 0,
    activated: true,
  });
  expect(r1.url).toContain("launch.agenticpages.test");

  const site = await fetchHost(server, "launch.agenticpages.test", "/");
  expect(site.status).toBe(200);
  expect(site.text).toContain("first");
  expect((await fetchHost(server, "launch.agenticpages.test", "/assets/file-119.txt")).text).toBe(
    "file 119",
  );
  expect((await fetchHost(server, "launch.agenticpages.test", "/.env")).status).toBe(404);

  await writeFile(join(dir, "index.html"), "<html><head></head><body>second</body></html>");
  const second = await cli(["publish", dir, "--site", "launch", "--json"], { key });
  expect(second.code).toBe(0);
  expect(second.json(output.record)).toMatchObject({
    created: false,
    version: { version: 2 },
    uploaded: 1,
    reused: 120,
  });
  expect((await fetchHost(server, "launch.agenticpages.test", "/")).text).toContain("second");

  const back = await cli(["versions", "rollback", "launch", "--json"], { key });
  expect(back.code).toBe(0);
  expect((await fetchHost(server, "launch.agenticpages.test", "/")).text).toContain("first");

  const versions = (await cli(["versions", "list", "launch", "--json"], { key })).json(
    output.versions,
  );
  expect(versions.activeVersion).toBe(1);
  // Version 0 is the placeholder every new site starts with.
  expect(versions.versions.map((v) => v.version)).toEqual([2, 1, 0]);
  const none = await cli(["versions", "rollback", "launch"], { key });
  expect(none.code).toBe(1);
  expect(none.stderr).toContain("(no_earlier_version)");
});

async function largeSite(): Promise<string> {
  const files: Record<string, string> = {
    "index.html": "<html><head></head><body>first</body></html>",
    ".env": "SECRET=1",
    "node_modules/x/index.js": "x",
  };
  for (let i = 0; i < 120; i++) files[`assets/file-${i}.txt`] = `file ${i}`;
  const dir = await writeSiteFolder(files);

  return dir;
}
