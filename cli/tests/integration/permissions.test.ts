import assert from "node:assert/strict";

import { it, expect } from "vitest";

import { fetchHost } from "../../../backend/tests/support/testkit";
import { cliFixture } from "../support/cli-fixture";
import { output } from "../support/cli-output";
import { writeSiteFolder } from "../support/write-site-folder";

it("lets admins list and read other Personal Drives without granting writes", async () => {
  const { server, cli } = await cliFixture();
  const owner = await server.user("pat@example.com");
  const member = await server.user("kim@example.com");
  const ws = (await cli(["workspaces", "create", "Team", "--json"], owner)).json(output.workspace)
    .workspace.id;
  const target = ["--workspace", ws, "--json"];
  expect((await cli(["members", "invite", member.user.email, ...target], owner)).code).toBe(0);
  const site = (await cli(["sites", "create", "Draft", ...target], member)).json(output.site).site;
  const drives = (await cli(["drives", "list", ...target], owner)).json(output.drives).drives;
  expect(drives).toMatchObject([
    { primary: true },
    { id: site.folderId, primary: false, role: "view", owner: { email: member.user.email } },
  ]);
  expect((await cli(["drives", "list", "--workspace", ws], owner)).stdout).toContain(
    member.user.email,
  );
  expect(
    (await cli(["pages", "list", "--folder", site.folderId, ...target], owner)).json(output.record)
      .pages,
  ).toMatchObject([{ id: site.id, role: "view" }]);
  const dir = await writeSiteFolder({ "index.html": "<p>Members only draft</p>" });
  expect((await cli(["publish", dir, "--site", site.id], member)).code).toBe(0);
  expect((await cli(["publish", dir, "--site", site.id], owner)).code).not.toBe(0);
  const view = (await cli(["pages", "open", site.subdomain, "--json"], owner)).json(output.view);
  expect(view).toMatchObject({ access: "allow", role: "view" });
  const url = new URL(view.frameUrl);
  const frame = await fetchHost(server, url.hostname, { path: url.pathname + url.search });
  expect(frame.status).toBe(302);
  const cookie = frame.headers.get("set-cookie")?.split(";")[0] ?? "";
  expect(
    (await fetchHost(server, url.hostname, { path: "/", headers: { cookie } })).text,
  ).toContain("Members only draft");
  for (const args of [
    ["folders", "rename", site.folderId, "New"],
    ["sites", "update", site.id, "--name", "New"],
  ]) {
    expect((await cli(args, owner)).stderr).toContain("forbidden");
  }
});

it("reports Personal Drive protections from the API", async () => {
  const { server, cli } = await cliFixture();
  const { key } = await server.user();
  const [drive] = (await cli(["drives", "list", "--json"], { key })).json(output.drives).drives;
  assert.ok(drive);
  expect(drive).toMatchObject({ personal: true, primary: true, name: "Personal Drive" });
  for (const args of [
    ["folders", "create", "Personal   Drive", "--drive"],
    ["folders", "rename", drive.id, "Changed"],
    ["folders", "delete", drive.id, "--yes"],
    ["folders", "share", drive.id, "member@example.com"],
    ["drives", "join", drive.id],
  ]) {
    const denied = await cli(args, { key });
    expect(denied.code).not.toBe(0);
    expect(denied.stderr).toMatch(/personal_drive|reserved_drive_name|not_found/);
  }
  const created = await cli(["sites", "create", "Example", "--json"], { key });
  expect(created.json(output.site).site.folderId).toBe(drive.id);
});

it("fails clearly without a key", async () => {
  const { cli } = await cliFixture();
  const response = await cli(["whoami"]);
  expect(response.code).toBe(3);
  expect(response.stderr).toMatch(/error: .+ \(unauthorized\)/);
  expect(response.stderr).toContain("agenticpages login");
});

it("fails clearly with a revoked or wrong key", async () => {
  const { cli } = await cliFixture();
  const response = await cli(["sites", "list"], { key: "ap_not_a_real_key" });
  expect(response.code).toBe(3);
  expect(response.stderr).toContain("(unauthorized)");
});

it("changes workspace and site labels independently without changing the original lookup", async () => {
  const { server, cli } = await cliFixture();
  const { key } = await server.user();
  const made = (await cli(["sites", "create", "Handbook", "--json"], { key })).json(output.site);
  const ws = await cli(
    ["workspaces", "update", "--subdomain", "acme", "--confirm-subdomain", "acme", "--json"],
    { key },
  );
  expect(ws.json(output.workspace).workspace.workspaceSubdomain).toBe("acme");
  const changed = await cli(["sites", "update", made.site.id, "--subdomain", "guides", "--json"], {
    key,
  });
  expect(changed.json(output.site).site.workspaceSiteUrl).toBe(
    "https://guides.acme.agenticpages.test",
  );
  expect(
    (await cli(["sites", "get", "handbook", "--json"], { key })).json(output.site).site
      .siteSubdomain,
  ).toBe("guides");
});

it("does not show another user's site", async () => {
  const { server, cli } = await cliFixture();
  const owner = await server.user();
  const outsider = await server.user();
  const made = (
    await cli(["sites", "create", "Mine", "--subdomain", "mine", "--json"], { key: owner.key })
  ).json(output.site);
  const response = await cli(["sites", "get", made.site.id], { key: outsider.key });
  expect(response.code).toBe(4);
  expect(response.stderr).toMatch(/No such site/);
  const json = await cli(["sites", "delete", made.site.id, "--yes", "--json"], {
    key: outsider.key,
  });
  expect(json.code).toBe(4);
  expect(json.json(output.error).error.status).toBe(404);
});

it("refuses admin commands for normal users", async () => {
  const { server, cli } = await cliFixture();
  const { key } = await server.user();
  const response = await cli(["users", "list"], { key });
  expect(response.code).toBe(3);
  expect(response.stderr).toContain("Not allowed:");
  expect(response.stderr).toContain("admin");
  const admin = await server.user("admin@example.com");
  const ok = await cli(["users", "list", "--json"], { key: admin.key });
  expect(ok.code).toBe(0);
  expect(ok.json(output.users).users.length).toBeGreaterThan(0);
});

it("asks for --yes before destructive commands when there is no terminal", async () => {
  const { server, cli } = await cliFixture();
  const { key } = await server.user();
  const made = (await cli(["sites", "create", "Throwaway", "--json"], { key })).json(output.site);
  const response = await cli(["sites", "delete", made.site.id], { key });
  expect(response.code).toBe(2);
  expect(response.stderr).toContain("--yes");
  const declined = await cli(["sites", "delete", made.site.id], {
    key,
    io: { stdinTTY: true, confirm: async () => false },
  });
  expect(declined.stderr).toContain("(cancelled)");
  expect((await cli(["sites", "delete", made.site.id, "--yes"], { key })).code).toBe(0);
});
