import assert from "node:assert/strict";

import { it, expect } from "vitest";

import { cliFixture } from "../support/cli-fixture";
import { output } from "../support/cli-output";

it("shows dashboard and page devices and paginates visitor activity with the same permissions as the API", async () => {
  const { server, cli } = await cliFixture();
  const { key } = await server.user();
  const other = await server.user();
  const { site, ws, email } = await inviteReader(server, key);
  const filters = ["--workspace", ws.id, "--site", site.id, "--days", "7"];
  const timeline = ["visitors", "timeline", email, ...filters, "--limit", "1"];
  const devices = [
    "analytics",
    "devices",
    ...filters,
    "--visitor",
    email,
    "--source",
    "viewer",
    "--kind",
    site.kind,
  ];
  const page = ["sites", "devices", site.id, "--days", "7"];
  const first = await cli([...timeline, "--json"], { key });
  expect(first.code, first.stderr).toBe(0);
  expect(first.json(output.timeline).items[0]?.type).toBe("email_sent");
  const last = await cli([...timeline, "--cursor", first.json(output.timeline).nextCursor], {
    key,
  });
  expect(last.stdout).toContain("Invited");
  for (const args of [devices, page]) {
    const result = await cli([...args, "--json"], { key });
    expect(result.code, result.stderr).toBe(0);
    expect(result.json(output.record)).toMatchObject({
      days: 7,
      source: "viewer",
    });
    expect(result.json(output.record).items).toContainEqual({
      device: "Mobile",
      views: 0,
      clicks: null,
      sessions: null,
    });
    expect((await cli(args, { key })).stdout).toContain("Desktop");
  }
  for (const args of [devices, page, timeline]) {
    expect((await cli(args, { key: other.key })).code).not.toBe(0);
  }
});

it("gets only the requested site statistics and keeps editor permissions", async () => {
  const { server, cli } = await cliFixture();
  const { key } = await server.user();
  const other = await server.user();
  const siteResponse: unknown = (
    await server.call("POST", "/api/sites", {
      key,
      json: { name: "Reports", accessLevel: "private" },
    })
  ).data;
  assert.ok(output.site(siteResponse));
  const { site } = siteResponse;
  const command = ["sites", "stats", site.id];
  const stats = (...args: string[]): ReturnType<typeof cli> => cli([...command, ...args], { key });
  const traffic = await stats("--section", "traffic", "--days", "7", "--json");
  expect(traffic.code, traffic.stderr).toBe(0);
  expect(traffic.json(output.record).daily).toHaveLength(7);
  expect(traffic.json(output.record)).not.toHaveProperty("readers");
  const readers = await stats("--section", "readers", "--limit", "2", "--json");
  expect(readers.json(output.record)).toEqual({ days: 30, readers: [], nextCursor: null });
  expect((await stats("--section", "readers")).stdout).toContain("No readers");
  expect((await stats("--section", "traffic")).stdout).toContain("views");
  expect((await stats("--json")).json(output.record)).toMatchObject({
    readers: [],
    totals: { views: 0 },
  });
  for (const args of [
    ["--section", "invalid"],
    ["--section", "traffic", "--cursor", "other"],
    ["--section", "readers", "--limit", "26"],
  ]) {
    expect((await stats(...args)).code).toBe(2);
  }
  for (const section of ["readers", "traffic"]) {
    expect((await cli([...command, "--section", section], other)).code).not.toBe(0);
  }
});

async function inviteReader(
  server: Awaited<ReturnType<typeof cliFixture>>["server"],
  key: string,
): Promise<{ site: { id: string; kind: string }; ws: { id: string }; email: string }> {
  const workspaceResponse: unknown = (
    await server.call("POST", "/api/workspaces", { key, json: { name: "Studio" } })
  ).data;
  assert.ok(output.workspace(workspaceResponse));
  const ws = workspaceResponse.workspace;
  const siteResponse: unknown = (
    await server.call("POST", "/api/sites", {
      key,
      json: { name: "Proposal", workspaceId: ws.id, accessLevel: "private" },
    })
  ).data;
  assert.ok(output.site(siteResponse));
  const { site } = siteResponse;
  const email = "reader+studio@example.org";
  await server.call("POST", `/api/sites/${site.id}/shares/send`, {
    key,
    json: { emails: [email] },
  });
  return { site, ws, email };
}
