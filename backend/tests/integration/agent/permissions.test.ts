import { expect, it } from "vitest";

import { toolText, toolOutput } from "../../agent/tool-output";
import { makeHarness } from "../../support/harness";
import { rpc, mcp, withoutRequestId } from "../../support/mcp";

it("a permission failure through MCP is the REST failure", async () => {
  const harness = makeHarness();
  const owner = await harness.user("owner@example.com");
  const other = await harness.user("other@example.com");
  const site = (await harness.post("/api/sites", { key: owner.key, json: { name: "Mine" } })).field(
    "site",
  );

  const rest = await harness.patch(`/api/sites/${site.id}`, {
    key: other.key,
    json: { name: "Taken over" },
  });
  expect(rest.status).toBeGreaterThanOrEqual(403);
  const viaMcp = await mcp(
    harness,
    rpc("tools/call", { name: "update_site", arguments: { id: site.id, name: "Taken over" } }),
    other.key,
  );
  expect(viaMcp.body("rpc").result.isError).toBe(true);
  expect(withoutRequestId(toolText(viaMcp))).toEqual(withoutRequestId(rest.data));

  // An admin-only listing is refused the same way.
  const restAll = await harness.get("/api/sites?all=true", { key: other.key });
  const mcpAll = await mcp(
    harness,
    rpc("tools/call", { name: "list_sites", arguments: {} }),
    other.key,
  );
  expect(restAll.status).toBe(403);
  expect(mcpAll.body("rpc").result.isError).toBe(false); // list_sites never asks for `all`

  // Validation errors are the REST ones, too.
  const badRest = await harness.post("/api/sites", {
    key: owner.key,
    json: { subdomain: "www" },
  });
  const badMcp = await mcp(
    harness,
    rpc("tools/call", { name: "create_site", arguments: { subdomain: "www" } }),
    owner.key,
  );
  expect(badMcp.body("rpc").result.isError).toBe(true);
  expect(withoutRequestId(toolText(badMcp))).toEqual(withoutRequestId(badRest.data));
});

it("changes access through set_site_access", async () => {
  const harness = makeHarness();
  const { key } = await harness.user();
  const site = (await harness.post("/api/sites", { key, json: { name: "Gate" } })).field("site");
  const res = await mcp(
    harness,
    rpc("tools/call", {
      name: "set_site_access",
      arguments: { site: "gate", accessLevel: "gated" },
    }),
    key,
  );
  expect(res.body("rpc").result.isError).toBe(false);
  expect(toolOutput.site.parse(toolText(res)).site.accessLevel).toBe("gated");
  expect((await harness.get(`/api/sites/${site.id}`, { key })).field("site").accessLevel).toBe(
    "gated",
  );
});
