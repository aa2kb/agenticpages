import { join } from "node:path";

import { it, expect } from "vitest";

import { addDomain, fetchHost } from "../../../backend/tests/support/testkit";
import { cliFixture } from "../support/cli-fixture";
import type { RunCommand } from "../support/cli-fixture";
import { output } from "../support/cli-output";
import { writeSiteFolder } from "../support/write-site-folder";

async function publishHandbook(cli: RunCommand, key: string): Promise<string> {
  const created = await cli(
    ["sites", "create", "Docs", "--subdomain", "handbook", "--access", "public", "--json"],
    { key },
  );
  expect(created.code).toBe(0);
  const siteId = created.json(output.site).site.id;

  const listed = await cli(["sites", "list"], { key });
  expect(listed.stdout).toContain("handbook");

  // A site can be named by subdomain instead of id.
  expect(
    (await cli(["sites", "get", "handbook", "--json"], { key })).json(output.site).site.id,
  ).toBe(siteId);
  expect(
    (await cli(["sites", "update", "handbook", "--name", "Docs v2", "--json"], { key })).json(
      output.site,
    ).site.name,
  ).toBe("Docs v2");

  expect(
    (await cli(["versions", "create", "handbook", "--json"], { key })).json(output.version).version
      .version,
  ).toBe(1);
  const dir = await writeSiteFolder({ "index.html": "<h1>v1</h1>", "about.html": "about" });
  const up = await cli(
    [
      "files",
      "upload",
      "handbook",
      "1",
      join(dir, "index.html"),
      join(dir, "about.html"),
      "--json",
    ],
    { key },
  );
  expect(up.code).toBe(0);
  const files = (await cli(["files", "list", "handbook", "1", "--json"], { key }))
    .json(output.files)
    .files.map((f) => f.path);
  expect(files).toHaveLength(2);
  expect(files).toEqual(expect.arrayContaining(["about.html", "index.html"]));
  expect(
    (await cli(["versions", "default-page", "handbook", "1", "about.html"], { key })).code,
  ).toBe(0);
  expect((await cli(["versions", "activate", "handbook", "1"], { key })).code).toBe(0);

  return siteId;
}
it("runs the step-by-step flow and serves the result", async () => {
  const { server, cli } = await cliFixture();
  const { key } = await server.user();
  const siteId = await publishHandbook(cli, key);
  const page = await fetchHost(server, "handbook.agenticpages.test", { path: "/" });
  expect(page.status).toBe(200);
  expect(page.text).toContain("about");
  await addDomain(server, siteId, { hostname: "docs.example.org" });
  expect((await cli(["sites", "get", "handbook", "--quiet"], { key })).stdout.trim()).toBe(
    "https://docs.example.org",
  );
  expect(
    (await cli(["sites", "get", "handbook", "--json"], { key })).json(output.site).site,
  ).toMatchObject({
    activeDomainUrl: "https://docs.example.org",
    hasHomePage: true,
  });

  expect(
    (await cli(["versions", "create", "handbook", "--base-version", "1", "--json"], { key })).json(
      output.version,
    ).version.version,
  ).toBe(2);
  expect(
    (
      await cli(
        ["files", "transfer", "handbook", "2", "copy", "index.html", "docs/start.html", "--json"],
        { key },
      )
    ).json(output.version).version.fileCount,
  ).toBe(3);
  expect(
    (await cli(["files", "transfer", "handbook", "2", "move", "docs/", "pages/"], { key })).code,
  ).toBe(0);
  const listedFiles = await cli(["files", "list", "handbook", "2", "--json"], { key });
  const moved = listedFiles.json(output.files).files[2];
  expect(moved?.path).toBe("pages/start.html");
  expect(moved?.createdAt).toBeTypeOf("string");
  expect(moved?.modifiedAt).toBeTypeOf("string");
  expect((await cli(["files", "list", "handbook", "2"], { key })).stdout).toContain("MODIFIED");
  expect(
    (await cli(["files", "delete", "handbook", "1", "index.html", "--yes"], { key })).code,
  ).toBe(0);
  expect((await cli(["sites", "access", "handbook", "private"], { key })).code).toBe(0);
  expect((await fetchHost(server, "handbook.agenticpages.test", { path: "/" })).status).not.toBe(
    200,
  );
});
