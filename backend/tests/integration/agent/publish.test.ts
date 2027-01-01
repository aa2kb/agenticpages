import { expect, it } from "vitest";

import { toolText, toolOutput } from "../../agent/tool-output";
import type { TestResponse, Harness } from "../../support/harness";
import { makeHarness } from "../../support/harness";
import { rpc, mcp, withoutRequestId } from "../../support/mcp";
import { sortedCopy } from "../../support/sorted-copy";

const publish = (
  harness: ReturnType<typeof makeHarness>,
  key: string,
  args: object,
): Promise<TestResponse> =>
  mcp(harness, rpc("tools/call", { name: "publish_site", arguments: args }), key);

async function verifyPublished(harness: Harness, key: string): Promise<{ id: string }> {
  const first = await publish(harness, key, {
    site: "launch",
    description: "Made by an agent",
    files: [
      { path: "index.html", content: "<h1>One</h1>" },
      { path: "css/site.css", content: "body{}" },
      { path: "logo.bin", content: btoa("\u0001\u0002"), encoding: "base64" },
    ],
  });
  expect(first.body("rpc").result.isError, JSON.stringify(first.data)).toBe(false);
  const out = toolText(first);
  const published = toolOutput.site.parse(out).site;
  expect(out).toMatchObject({
    created: true,
    version: 1,
    files: 3,
    active: true,
    url: "https://launch.agenticpages.test",
  });

  const site = (await harness.get(`/api/sites/${published.id}`, { key })).field("site");
  expect(site).toMatchObject({
    subdomain: "launch",
    activeVersion: 1,
    description: "Made by an agent",
  });
  const files = (await harness.get(`/api/sites/${published.id}/versions/1/files`, { key })).body(
    "files",
  );
  expect(sortedCopy(files.files.map((f) => f.path))).toEqual([
    "css/site.css",
    "index.html",
    "logo.bin",
  ]);
  expect(files.version.defaultPage).toBe("index.html");
  return published;
}
it("creates a site, stores the files, makes them live; rollback goes back", async () => {
  const harness = makeHarness();
  const { key } = await harness.user();
  const published = await verifyPublished(harness, key);

  // A second publish makes version 2 with only the new files, then rollback returns to version 1.
  const second = toolText(
    await publish(harness, key, {
      site: "launch",
      files: [{ path: "index.html", content: "<h1>Two</h1>" }],
    }),
  );
  expect(second).toMatchObject({ created: false, version: 2, files: 1, active: true });
  expect(
    (await harness.get(`/api/sites/${published.id}/versions/2/files`, { key })).field("files"),
  ).toHaveLength(1);
  const back = await mcp(
    harness,
    rpc("tools/call", { name: "rollback_site", arguments: { site: "launch" } }),
    key,
  );
  expect(toolOutput.rollback.parse(toolText(back)).activeVersion).toBe(1);
  expect(
    (await harness.get(`/api/sites/${published.id}`, { key })).field("site").activeVersion,
  ).toBe(1);
  const none = await mcp(
    harness,
    rpc("tools/call", { name: "rollback_site", arguments: { site: "launch", version: 0 } }),
    key,
  );
  expect(toolOutput.rollback.parse(toolText(none)).activeVersion).toBe(0);
  const nothingOlder = await mcp(
    harness,
    rpc("tools/call", { name: "rollback_site", arguments: { site: "launch" } }),
    key,
  );
  expect(nothingOlder.body("rpc").result.isError).toBe(true);
  expect(toolOutput.failure.parse(toolText(nothingOlder)).error.code).toBe("no_older_version");
});

it("refuses to publish to someone else's site with the REST error", async () => {
  const harness = makeHarness();
  const owner = await harness.user("owner@example.com");
  const other = await harness.user("other@example.com");
  const site = (
    await harness.post("/api/sites", { key: owner.key, json: { name: "Private Work" } })
  ).field("site");
  const rest = await harness.post(`/api/sites/${site.id}/versions`, { key: other.key });
  const res = await publish(harness, other.key, {
    site: site.id,
    files: [{ path: "index.html", content: "x" }],
  });
  expect(res.body("rpc").result.isError).toBe(true);
  expect(withoutRequestId(toolText(res))).toEqual(withoutRequestId(rest.data));
});

it("adds a platform name through add_domain and checks its arguments", async () => {
  const harness = makeHarness();
  const { key } = await harness.user("admin@example.com");
  await harness.post("/api/sites", { key, json: { name: "Dom" } });
  const bad = await mcp(
    harness,
    rpc("tools/call", { name: "add_domain", arguments: { site: "dom" } }),
    key,
  );
  expect(toolOutput.failure.parse(toolText(bad)).error.code).toBe("invalid_request");
  const ok = await mcp(
    harness,
    rpc("tools/call", { name: "add_domain", arguments: { site: "dom", name: "extra" } }),
    key,
  );
  expect(ok.body("rpc").result.isError, JSON.stringify(ok.data)).toBe(false);
  expect(toolOutput.domain.parse(toolText(ok)).domain).toMatchObject({
    hostname: "extra.agenticpages.test",
    type: "organization",
  });
});
