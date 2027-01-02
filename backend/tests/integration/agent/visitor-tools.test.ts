import { expect, it } from "vitest";

import { toolOutput, toolText } from "../../agent/tool-output";
import { mcp, rpc } from "../../support/mcp";
import { required } from "../../support/required";
import { guest, visitorNumbers } from "../../support/visitor-numbers-fixture";

it("offers the visitor filters and comments to agents, with the same answer as the API", async () => {
  const { h: harness, ws, owner, page, comment, discussion } = await visitorNumbers();
  const site = await page(owner.key, { name: "Plan" });
  await comment({ id: "cm_agent", siteId: site.id });
  const { tools } = toolOutput.tools.parse((await mcp(harness, rpc("tools/list"))).data).result;
  const inputs = (name: string): string[] =>
    Object.keys(required(tools.find((tool) => tool.name === name)?.inputSchema.properties));
  expect(inputs("list_visitors")).toContain("site");
  expect(inputs("get_visitor")).toContain("site");
  expect(inputs("list_visitor_comments")).toEqual(
    expect.arrayContaining(["ws", "email", "site", "page", "limit"]),
  );
  const called = await mcp(
    harness,
    rpc("tools/call", {
      name: "list_visitor_comments",
      arguments: { ws: ws.id, email: guest, site: site.id },
    }),
    owner.key,
  );
  expect(called.body("rpc").result.isError).toBe(false);
  expect(toolText(called)).toEqual(await discussion(`site=${site.id}`));
});
