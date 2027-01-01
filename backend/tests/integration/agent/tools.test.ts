import { expect, it } from "vitest";

import { COMPOSITE_TOOLS } from "../../../lib/agent/composite/composite-tools";
import { toolText, toolOutput } from "../../agent/tool-output";
import { makeHarness } from "../../support/harness";
import { rpc, mcp } from "../../support/mcp";
import { required } from "../../support/required";

it("lists tools without a key: composites first, generated ones as snake_case, no secrets", async () => {
  const harness = makeHarness();
  const res = await mcp(harness, rpc("tools/list"));
  const { tools } = toolOutput.tools.parse(res.data).result;
  const names = tools.map((t) => t.name);
  for (const t of COMPOSITE_TOOLS) expect(names).toContain(t.name);
  expect(new Set(names).size).toBe(names.length);
  expect(names).toContain("create_site");
  expect(names).toContain("update_site");
  for (const hidden of [
    "create_api_key",
    "approve_device_connect",
    "receive_clerk_webhook",
    "exchange_session",
  ]) {
    expect(names).not.toContain(hidden);
  }
  for (const t of tools) {
    expect(t.inputSchema.type).toBe("object");
    expect(t.description.length).toBeGreaterThan(0);
    expect(JSON.stringify(t.inputSchema)).not.toContain("$ref");
  }
  const create = tools.find((t) => t.name === "create_site")!;
  expect(Object.keys(required(create.inputSchema.properties))).toEqual(
    expect.arrayContaining(["name", "subdomain", "description"]),
  );
});

it("tools/call without a key is an MCP error that says how to get one", async () => {
  const harness = makeHarness();
  const res = await mcp(harness, rpc("tools/call", { name: "list_sites", arguments: {} }));
  expect(res.status).toBe(200);
  expect(res.body("rpcError").error.code).toBe(-32_001);
  expect(res.body("rpcError").error.message).toContain("agenticpages login");
  expect(res.body("rpcError").error.message).toContain("https://app.agenticpages.test/keys");
});

it("a key that is not valid gets 401 with WWW-Authenticate, even for tools/list", async () => {
  const harness = makeHarness();
  for (const key of [`ap_${"0".repeat(40)}`, "not-a-key"]) {
    const res = await mcp(harness, rpc("tools/list"), key);
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toMatch(/^Bearer/);
  }
});

it("an unknown tool is an invalid-params error", async () => {
  const harness = makeHarness();
  const { key } = await harness.user();
  const res = await mcp(harness, rpc("tools/call", { name: "nope", arguments: {} }), key);
  expect(res.body("rpcError").error.code).toBe(-32_602);
});

it("creates and lists a site with a real key; the REST API sees the same site", async () => {
  const harness = makeHarness();
  const { key, user } = await harness.user();
  const made = await mcp(
    harness,
    rpc("tools/call", {
      name: "create_site",
      arguments: { name: "Agent Made", description: "from mcp" },
    }),
    key,
  );
  expect(made.body("rpc").result.isError).toBe(false);
  const site = toolOutput.site.parse(toolText(made)).site;
  expect(site).toMatchObject({ name: "Agent Made", subdomain: "agent-made", ownerId: user.id });
  expect(toolOutput.structured.parse(made.data).result.structuredContent.site.id).toBe(site.id);

  const list = toolText(
    await mcp(harness, rpc("tools/call", { name: "list_sites", arguments: {} }), key),
  );
  expect(toolOutput.sites.parse(list).sites.map((s) => s.id)).toEqual([site.id]);
  const rest = await harness.get(`/api/sites/${site.id}`, { key });
  expect(rest.field("site").id).toBe(site.id);
});

it("get_site finds a site by name, address or id", async () => {
  const harness = makeHarness();
  const { key } = await harness.user();
  const site = (await harness.post("/api/sites", { key, json: { name: "Find Me" } })).field("site");
  for (const ref of [site.id, "find-me", "Find Me"]) {
    const res = await mcp(
      harness,
      rpc("tools/call", { name: "get_site", arguments: { site: ref } }),
      key,
    );
    expect(res.body("rpc").result.isError).toBe(false);
    expect(toolOutput.site.parse(toolText(res)).site.id).toBe(site.id);
    expect(toolOutput.versions.parse(toolText(res)).versions.map((v) => v.version)).toEqual([0]);
  }
  const missing = await mcp(
    harness,
    rpc("tools/call", { name: "get_site", arguments: { site: "nothing-here" } }),
    key,
  );
  expect(missing.body("rpc").result.isError).toBe(true);
  expect(toolOutput.failure.parse(toolText(missing)).error.code).toBe("not_found");
});
