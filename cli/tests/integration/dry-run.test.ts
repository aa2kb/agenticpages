import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { it, expect } from "vitest";

import { fetchHost } from "../../../backend/tests/support/testkit";
import { cliFixture } from "../support/cli-fixture";
import { output } from "../support/cli-output";
import { writeSiteFolder } from "../support/write-site-folder";

it("shows what would change without changing anything", async () => {
  const { server, cli } = await cliFixture();
  const { key } = await server.user();
  const dir = await writeSiteFolder({ "index.html": "<p>1</p>", "a.css": "a{}" });
  const planned = await cli(["publish", dir, "--site", "dry", "--dry-run", "--json"], { key });
  expect(planned.code).toBe(0);
  expect(planned.json(output.record)).toMatchObject({
    dryRun: true,
    site: null,
    createSite: { name: "dry", subdomain: "dry" },
    files: 2,
    upload: 2,
    unchanged: 0,
    defaultPage: "index.html",
    checkedWithServer: true,
  });
  expect((await cli(["sites", "list", "--json"], { key })).json(output.record).sites).toHaveLength(
    0,
  );

  await cli(["publish", dir, "--site", "dry", "--access", "public"], { key });
  await writeFile(join(dir, "index.html"), "<p>2</p>");
  await writeFile(join(dir, "new.txt"), "new");
  const report = (
    await cli(["publish", dir, "--site", "dry", "--dry-run", "--json"], { key })
  ).json(output.plan);
  expect(report).toMatchObject({
    comparedWith: 1,
    files: 3,
    upload: 2,
    unchanged: 1,
    createSite: null,
  });
  expect(Object.fromEntries(report.paths.map((p) => [p.path, p.status]))).toEqual({
    "a.css": "unchanged",
    "index.html": "changed",
    "new.txt": "new",
  });
  const versions = (await cli(["versions", "list", "dry", "--json"], { key })).json(
    output.versions,
  );
  expect(versions.versions.map((v) => v.version)).toEqual([1, 0]);
  expect((await fetchHost(server, "dry.agenticpages.test", { path: "/" })).text).toContain("1");

  await checkOffline(cli, dir, key);
});

it("leaves out what .agenticpagesignore lists", async () => {
  const { server, cli } = await cliFixture();
  const { key } = await server.user();
  const dir = await writeSiteFolder({
    ".agenticpagesignore": "# build leftovers\n*.log\n!keep.log\ndrafts/\n/secret.txt\n",
    "index.html": "hi",
    "debug.log": "x",
    "keep.log": "kept",
    "drafts/post.html": "draft",
    "secret.txt": "s",
    "docs/secret.txt": "not anchored here",
  });
  const response = (
    await cli(["publish", dir, "--site", "ignored", "--access", "public", "--json"], { key })
  ).json(output.record);
  expect(response).toMatchObject({ files: 3, ignored: 3 });
  const paths = (await cli(["files", "list", "ignored", "1", "--json"], { key }))
    .json(output.files)
    .files.map((f) => f.path);
  expect(paths).toHaveLength(3);
  expect(paths).toEqual(expect.arrayContaining(["docs/secret.txt", "index.html", "keep.log"]));
  expect(
    (await fetchHost(server, "ignored.agenticpages.test", { path: "/.agenticpagesignore" })).status,
  ).toBe(404);
});

it("draws a progress line only when stderr is a terminal", async () => {
  const { server, cli } = await cliFixture();
  const { key } = await server.user();
  const files: Record<string, string> = {};
  for (let i = 0; i < 10; i++) files[`f${i}.txt`] = `f${i}`;
  const dir = await writeSiteFolder(files);
  const piped = await cli(["publish", dir, "--site", "piped"], { key });
  expect(piped.stderr).not.toContain("\r");
  const tty = await cli(["publish", dir, "--site", "tty-one"], { key, io: { stderrTTY: true } });
  expect(tty.code).toBe(0);
  expect(tty.stderr).toContain("\r\u001B[2KHashing");
  const quiet = await cli(["publish", dir, "--site", "tty-two", "--quiet"], {
    key,
    io: { stderrTTY: true },
  });
  expect(quiet.stderr).toBe("");
});

async function checkOffline(
  cli: Awaited<ReturnType<typeof cliFixture>>["cli"],
  dir: string,
  key: string,
): Promise<void> {
  const human = await cli(["publish", dir, "--site", "dry", "--dry-run"], { key });
  expect(human.stdout).toContain("Dry run: nothing was changed.");
  expect(human.stdout).toMatch(/changed\s+index\.html/);
  // Without a key only the local checks run.
  const offline = await cli(["publish", dir, "--dry-run", "--json"]);
  expect(offline.code).toBe(0);
  expect(offline.json(output.record)).toMatchObject({
    checkedWithServer: false,
    site: null,
    createSite: null,
    upload: 3,
  });
  // A wrong --default-page is a usage error before anything is sent.
  expect(
    (await cli(["publish", dir, "--site", "dry", "--default-page", "missing.html"], { key })).code,
  ).toBe(2);
}
