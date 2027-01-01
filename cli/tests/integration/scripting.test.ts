import { it, expect } from "vitest";

import { cliFixture } from "../support/cli-fixture";
import { output } from "../support/cli-output";
import { writeSiteFolder } from "../support/write-site-folder";

it("prints only the essential value with --quiet", async () => {
  const { server, cli } = await cliFixture();
  const { key } = await server.user();
  const made = await cli(["sites", "create", "Quiet", "--subdomain", "quiet-one", "--quiet"], {
    key,
  });
  expect(made.code).toBe(0);
  expect(made.stdout).toMatch(/^st_[A-Za-z0-9]+\n$/);
  await cli(["sites", "create", "Other", "--subdomain", "quiet-two"], { key });
  const list = await cli(["sites", "list", "-q"], { key });
  expect(list.stdout.trim().split("\n")).toHaveLength(2);
  expect(list.stdout).not.toMatch(/ID|NAME/);
  // Plain actions print nothing at all.
  const updated = await cli(["sites", "update", "quiet-one", "--name", "Renamed", "-q"], { key });
  expect(updated).toMatchObject({ code: 0, stdout: "", stderr: "" });
  // --json wins over --quiet.
  expect(
    (await cli(["sites", "get", "quiet-one", "--json", "--quiet"], { key })).json(output.site).site
      .name,
  ).toBe("Renamed");

  const dir = await writeSiteFolder({ "index.html": "<p>q</p>" });
  const pub = await cli(["publish", dir, "--site", "quiet-three", "--quiet"], { key });
  expect(pub.code).toBe(0);
  expect(pub.stdout.trim()).toMatch(/^https?:\/\/quiet-three\.agenticpages\.test/);
  expect(pub.stderr).toBe("");
});

it("never asks on a pipe: every destructive command needs --yes", async () => {
  const { server, cli } = await cliFixture();
  const { key } = await server.user();
  await cli(["sites", "create", "Conf", "--subdomain", "conf"], { key });
  const dir = await writeSiteFolder({ "index.html": "x" });
  await cli(["publish", dir, "--site", "conf"], { key });
  const asked: string[] = [];
  for (const argv of [
    ["files", "delete", "conf", "1", "index.html"],
    ["sites", "delete", "conf"],
    ["keys", "revoke", "ak_x"],
    ["connect", "remove", "ak_x"],
  ]) {
    const response = await cli(argv, {
      key,
      io: {
        confirm: async (question) => {
          asked.push(question);
          return true;
        },
      },
    });
    expect(response.code, argv.join(" ")).toBe(2);
    expect(response.stderr).toContain("--yes");
  }
  expect(asked).toEqual([]);
  expect(
    (await cli(["files", "list", "conf", "1", "--json"], { key })).json(output.files).files,
  ).toHaveLength(1);
  // On a terminal the question is asked, and yes goes ahead.
  const ok = await cli(["files", "delete", "conf", "1", "index.html"], {
    key,
    io: { stdinTTY: true, confirm: async () => true },
  });
  expect(ok.code).toBe(0);
});

it("uses exit 3 for auth, 4 for not found, 1 for other errors and 0 for success", async () => {
  const { server, cli } = await cliFixture();
  const { key } = await server.user();
  expect((await cli(["sites", "list"])).code).toBe(3);
  expect((await cli(["sites", "get", "st_doesnotexist0000"], { key })).code).toBe(4);
  expect((await cli(["sites", "get", "no-such-site"], { key })).code).toBe(4);
  expect((await cli(["users", "list"], { key })).code).toBe(3);
  await cli(["sites", "create", "Dup", "--subdomain", "dup-name"], { key });
  expect((await cli(["sites", "create", "Dup", "--subdomain", "dup-name"], { key })).code).toBe(1);
  expect((await cli(["sites", "list"], { key })).code).toBe(0);
});
