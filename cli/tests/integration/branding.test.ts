import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { it, expect } from "vitest";

import { cliFixture } from "../support/cli-fixture";
import { output } from "../support/cli-output";

it("confirms workspace changes and reads versioned bytes without overwriting local files", async () => {
  const { server, home, cli } = await cliFixture();
  const auth = await server.user();
  const rename = ["workspaces", "update", "--subdomain", "my-team"];
  const rejected = await cli(rename, auth);
  expect(rejected.code).toBe(2);
  expect(rejected.stderr).toContain("24 hours");
  expect((await cli([...rename, "--confirm-subdomain", "another"], auth)).code).toBe(2);
  const logo =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  await writeFile(join(home, "logo.png"), logo, "base64");
  const saved = await cli(
    [
      ...rename,
      "--confirm-subdomain",
      "my-team",
      "--header-logo",
      "logo.png",
      "--header-accent",
      "#123abc",
      "--json",
    ],
    auth,
  );
  expect(saved.json(output.workspace).workspace.settings).toMatchObject({
    headerLogo: `data:image/png;base64,${logo}`,
    headerAccent: "#123abc",
  });
  const created = (await cli(["sites", "create", "My deck", "--json"], auth)).json(
    output.site,
  ).site;
  const site = created.id;
  const updated = await cli(["sites", "update", site, "--no-header", "--json"], auth);
  expect(updated.json(output.site).site).toMatchObject({ role: "manage", headerEnabled: false });
  expect((await cli(["files", "upload", site, "0", "logo.png"], auth)).code).toBe(0);
  const read = ["files", "preview", site, "0", "logo.png", "--output", "saved.png", "--json"];
  expect((await cli(read, auth)).code).toBe(0);
  expect((await readFile(join(home, "saved.png"))).toString("base64")).toBe(logo);
  expect((await cli(read, auth)).code).not.toBe(0);
  expect(
    (
      await cli(
        ["files", "preview", site, "0", "logo.png", "--output", "private.png"],
        await server.user(),
      )
    ).code,
  ).toBe(4);
});
