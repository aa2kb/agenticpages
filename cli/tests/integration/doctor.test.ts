import { it, expect } from "vitest";

import { cliFixture } from "../support/cli-fixture";
import { output } from "../support/cli-output";
import { createDatedFetch } from "../support/create-test-io";

it("passes on a good setup", async () => {
  const { server, serverFetch, cli } = await cliFixture();
  const { key, user } = await server.user();
  const response = await cli(["doctor", "--json"], {
    key,
    io: { fetch: createDatedFetch(serverFetch, 0) },
  });
  expect(response.code).toBe(0);
  const report = response.json(output.doctor);
  expect(report.ok).toBe(true);
  expect(Object.fromEntries(report.checks.map((c) => [c.name, c.status]))).toEqual({
    node: "ok",
    api: "ok",
    clock: "ok",
    key: "ok",
  });
  expect(JSON.stringify(report)).toContain(user.email);
  expect(JSON.stringify(report)).not.toContain(key);
});

it("fails on an old Node.js, a rejected key or a wrong clock, and prints one JSON document", async () => {
  const { serverFetch, cli } = await cliFixture();
  const response = await cli(["doctor", "--json"], {
    key: "ap_not_a_real_key",
    io: { fetch: createDatedFetch(serverFetch, -10 * 60_000), nodeVersion: "18.19.0" },
  });
  expect(response.code).toBe(1);
  const report = response.json(output.doctor);
  expect(report.ok).toBe(false);
  const status = Object.fromEntries(report.checks.map((c) => [c.name, c.status]));
  expect(status).toMatchObject({ node: "fail", api: "ok", clock: "fail", key: "fail" });
  const warn = (
    await cli(["doctor", "--json"], { io: { fetch: createDatedFetch(serverFetch, 60_000) } })
  ).json(output.doctor);
  expect(warn.checks.find((c) => c.name === "clock")?.status).toBe("warn");
  expect(warn.checks.find((c) => c.name === "key")).toMatchObject({
    status: "warn",
    detail: "Not signed in",
  });
  const human = await cli(["doctor"], { io: { fetch: createDatedFetch(serverFetch, 0) } });
  expect(human.code).toBe(0);
  expect(human.stdout).toContain("agenticpages login");
});

it("prints completion scripts and rejects unknown shells", async () => {
  const { cli } = await cliFixture();
  for (const shell of ["bash", "zsh", "fish"]) {
    const response = await cli(["completion", shell]);
    expect(response.code, shell).toBe(0);
    expect(response.stdout).toContain("publish");
  }
  expect((await cli(["completion", "powershell"])).code).toBe(2);
  expect((await cli(["completion", "bash", "--json"])).json(output.record).script).toContain(
    "complete -o bashdefault",
  );
});
