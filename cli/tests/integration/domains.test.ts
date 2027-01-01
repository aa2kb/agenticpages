import { it, expect } from "vitest";

import { cliFixture } from "../support/cli-fixture";

it("lists domains and reads analytics", async () => {
  const { server, cli } = await cliFixture();
  const { key } = await server.user();
  await cli(["sites", "create", "Dom", "--subdomain", "dom"], { key });
  expect((await cli(["analytics", "weekly", "dom", "--json"], { key })).code).toBe(0);
  expect((await cli(["domains", "available", "--json"], { key })).code).toBe(0);
  expect((await cli(["domains", "list", "dom", "--json"], { key })).code).toBe(0);
  expect((await cli(["injection", "get", "dom"], { key })).code).toBe(2);
  expect((await cli(["approvals", "list"], { key })).code).toBe(2);
});
