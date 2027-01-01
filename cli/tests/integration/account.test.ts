import assert from "node:assert/strict";
import { stat } from "node:fs/promises";
import { join } from "node:path";

import { it, expect, vi } from "vitest";

import { applyEvent } from "../../../backend/lib/services/clerk-sync";
import { runCli } from "../../src/run";
import { cliFixture } from "../support/cli-fixture";
import { output } from "../support/cli-output";
import { createBanEvent } from "../support/create-ban-event";

it("logs in with a key, saves it with mode 0600 and logs out", async () => {
  const { server, home, cli } = await cliFixture();
  const { key, user } = await server.user();
  const response = await cli(["login", "--key", key]);
  expect(response.code).toBe(0);
  expect(response.stdout + response.stderr).not.toContain(key);
  const file = join(home, ".config", "agenticpages", "credentials.json");
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  const me = await cli(["whoami", "--json"]);
  expect(me.json(output.identity).user.email).toBe(user.email);
  expect((await cli(["logout"])).code).toBe(0);
  expect((await cli(["whoami"])).code).toBe(3);
});

it("rejects a key that does not work, without saving it", async () => {
  const { home, cli } = await cliFixture();
  const response = await cli(["login", "--key", "ap_wrong"]);
  expect(response.code).toBe(3);
  await expect(stat(join(home, ".config", "agenticpages", "credentials.json"))).rejects.toThrow();
});

it("logs in with the device flow approved from another CLI", async () => {
  const { server, makeIo, cli } = await cliFixture();
  const { key, user } = await server.user();
  let approved = false;
  const errLines: string[] = [];
  const io = makeIo({
    stderr: (t) => void errLines.push(t),
    sleep: async () => {
      if (approved) return;
      const code = /\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/.exec(errLines.join(""))?.[1];
      assert.ok(code);
      const show = await cli(["connect", "device", "show", code, "--json"], { key });
      expect(show.json(output.device).clientName).toContain("test-mac");
      expect((await cli(["connect", "device", "approve", code], { key })).code).toBe(0);
      approved = true;
    },
  });
  const code = await runCli(["login"], io);
  expect(code).toBe(0);
  expect(io.out.join("") + errLines.join("")).toContain(user.email);
  expect((await cli(["whoami", "--json"])).json(output.identity).user.email).toBe(user.email);
  expect(
    (await cli(["connect", "list", "--json"], { key })).json(output.record).connections,
  ).toHaveLength(1);
  server.env.CLERK_SECRET_KEY = "fixture";
  const clerk = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Clerk offline"));
  try {
    expect((await cli(["whoami"])).code).toBe(0);
    const ban = createBanEvent(user);
    expect(
      await applyEvent(server.db, server.env, {
        type: "user.updated",
        data: ban,
        timestamp: ban.updated_at,
      }),
    ).toBe("applied");
    expect((await cli(["whoami"])).code).toBe(3);
    expect(clerk).not.toHaveBeenCalled();
  } finally {
    clerk.mockRestore();
  }
});

it("reports health with status", async () => {
  const { cli } = await cliFixture();
  const response = await cli(["status", "--json"]);
  expect(response.code).toBe(0);
  expect(response.json(output.record).status).toBe("ok");
});

it("prints the agent skill", async () => {
  const { cli } = await cliFixture();
  const response = await cli(["skill"]);
  expect(response.code).toBe(0);
  expect(response.stdout).toContain("agenticpages");
});

it("creates, lists and revokes keys", async () => {
  const { server, cli } = await cliFixture();
  const { key } = await server.user();
  const made = (await cli(["keys", "create", "ci", "--json"], { key })).json(output.record);
  expect(made.apiKey).toMatch(/^ap_/);
  const list = (await cli(["keys", "list", "--json"], { key })).json(output.keys);
  const ci = list.keys.find((k) => k.name === "ci");
  assert.ok(ci);
  expect((await cli(["keys", "revoke", ci.id, "--yes"], { key })).code).toBe(0);
});
