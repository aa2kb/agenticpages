/** `--workspace` picks the workspace for site names, folders and lists. */
import { expect, it } from "vitest";

import { check } from "../../src/replies/check";
import { cliFixture } from "../support/cli-fixture";
import { output } from "../support/cli-output";

const named = check.object({ name: check.text });

it("looks up a site name in the chosen workspace, in every command that takes one", async () => {
  const { server, cli } = await cliFixture();
  const auth = await server.user();
  const made = await server.post("/api/workspaces", { key: auth.key, json: { name: "Second" } });
  const second = made.field("workspace").id;
  const site = await server.post("/api/sites", {
    key: auth.key,
    json: { name: "Elsewhere", subdomain: "elsewhere", workspaceId: second },
  });
  const first = (await server.get("/api/workspaces", { key: auth.key }))
    .field("workspaces")
    .find(({ id }) => id !== second);
  expect(first).toBeDefined();
  await cli(["workspaces", "switch", first?.id ?? ""], auth);
  const wanted = ["--workspace", second];

  const unknown = await cli(["sites", "get", "elsewhere"], auth);
  expect(unknown.code).not.toBe(0);
  expect(unknown.stderr).toContain('No site of yours matches "elsewhere"');
  const found = await cli(["sites", "get", "elsewhere", ...wanted, "--json"], auth);
  expect(found.json(output.site).site.id).toBe(site.field("site").id);
  for (const command of [
    ["versions", "list", "elsewhere"],
    ["shares", "list", "elsewhere"],
    ["domains", "list", "elsewhere"],
    ["sites", "access", "elsewhere", "workspace"],
    ["sites", "archive", "elsewhere"],
  ]) {
    expect((await cli([...command, ...wanted], auth)).code).toBe(0);
    expect((await cli(command, auth)).code).not.toBe(0);
  }
  const links = check.object({ links: check.list(named) });
  const inFirst = ["sites", "links", "--workspace", first?.id ?? "", "--json"];
  expect((await cli(inFirst, auth)).json(links).links).toEqual([]);
  const inSecond = (await cli(["sites", "links", ...wanted, "--json"], auth)).json(links).links;
  expect(inSecond.map(({ name }) => name)).toEqual(["Elsewhere"]);
  expect((await cli(["viewers", "list", ...wanted], auth)).code).toBe(0);
});

it("lists folders, and shows where a page and a folder belong", async () => {
  const { server, cli } = await cliFixture();
  const auth = await server.user();
  const createFolder = async (name: string, args: string[]): Promise<string> =>
    (await cli(["folders", "create", name, ...args, "--quiet"], auth)).stdout.trim();
  const drive = await createFolder("Sales", ["--drive"]);
  const folder = await createFolder("Decks", ["--in", drive]);
  const list = check.object({ folders: check.list(named) });
  const children = await cli(["folders", "list", "--parent", drive, "--json"], auth);
  expect(children.json(list).folders.map(({ name }) => name)).toEqual(["Decks"]);
  const search = await cli(["folders", "list", "--search", "sal", "--sort", "name"], auth);
  expect(search.stdout).toContain("Sales");
  expect(search.stdout).not.toContain("Decks");
  expect((await cli(["folders", "get", folder], auth)).stdout).toContain("Sales / Decks");
});
