import { expect, it } from "vitest";

import { makeHarness } from "../../support/harness";
import { rpc, mcp } from "../../support/mcp";

const APEX = "agenticpages.test";
it("initialize negotiates the protocol version and needs no key", async () => {
  const harness = makeHarness();
  for (const version of ["2025-06-18", "2025-03-26"]) {
    const res = await mcp(
      harness,
      rpc("initialize", {
        protocolVersion: version,
        capabilities: {},
        clientInfo: { name: "t", version: "1" },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: version,
        serverInfo: { name: "agenticpages" },
        capabilities: { tools: {} },
      },
    });
  }
  const unknown = await mcp(harness, rpc("initialize", { protocolVersion: "1999-01-01" }));
  expect(unknown.body("protocol").result.protocolVersion).toBe("2025-06-18");
});

it("answers ping and returns 202 for notifications", async () => {
  const harness = makeHarness();
  expect((await mcp(harness, rpc("ping"))).data).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
  const note = await mcp(harness, { jsonrpc: "2.0", method: "notifications/initialized" });
  expect(note.status).toBe(202);
  expect(note.data).toBe("");
});

it("handles a batch and drops the notifications from it", async () => {
  const harness = makeHarness();
  const res = await mcp(harness, [
    rpc("ping", undefined, 1),
    { jsonrpc: "2.0", method: "notifications/initialized" },
    rpc("ping", undefined, "b"),
  ]);
  expect(res.status).toBe(200);
  expect(res.body("batch").map((r) => r.id)).toEqual([1, "b"]);
});

it("rejects invalid JSON and invalid JSON-RPC", async () => {
  const harness = makeHarness();
  const bad = await harness.post("/mcp", {
    body: "{not json",
    headers: { "content-type": "application/json" },
  });
  expect(bad.status).toBe(400);
  expect(bad.body("rpcError").error.code).toBe(-32_700);
  const notRpc = await mcp(harness, { hello: "world" });
  expect(notRpc.body("rpcError").error.code).toBe(-32_600);
  const noMethod = await mcp(harness, rpc("does/not/exist"));
  expect(noMethod.body("rpcError").error.code).toBe(-32_601);
  const empty = await mcp(harness, []);
  expect(empty.status).toBe(400);
  const wrongVersion = await harness.post("/mcp", {
    json: rpc("ping"),
    headers: { "mcp-protocol-version": "2020-01-01" },
  });
  expect(wrongVersion.status).toBe(400);
});

it("GET and DELETE are 405 with an Allow header; preflight works", async () => {
  const harness = makeHarness();
  for (const method of ["GET", "DELETE"]) {
    const res = await harness.call(method, "/mcp", { host: APEX });
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST, OPTIONS");
  }
  const pre = await harness.call("OPTIONS", "/mcp", {
    headers: {
      origin: "https://client.example",
      "access-control-request-method": "POST",
      "access-control-request-headers": "authorization,content-type",
    },
  });
  expect(pre.status).toBe(204);
  expect(pre.headers.get("access-control-allow-origin")).toBe("*");
  expect(pre.headers.get("access-control-allow-headers")?.toLowerCase()).toContain("authorization");
});
