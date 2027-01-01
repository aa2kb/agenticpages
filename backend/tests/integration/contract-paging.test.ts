import { afterEach, expect, it, vi } from "vitest";

import { API_OPS, getDoc, opDoc, expectError } from "../support/contract-helpers";
import { makeHarness } from "../support/harness";
import { apiContract } from "../support/read-contract";
import { required } from "../support/required";

afterEach(() => vi.restoreAllMocks());
const STATIC_LISTS: ReadonlySet<string> = new Set([
  "listAvailableDomains",
  "listReservedSubdomains",
  "listCliFiles",
]);
// Views, not tables: one person's workspaces, one folder's directory, one page's threads, the grouped comment inbox
// (newest 50 pages) and the visitor summary. docs/features/team-workspaces.md.
const VIEWS: ReadonlySet<string> = new Set([
  "listWorkspaces",
  "listJoinableWorkspaces",
  "listPages",
  "listComments",
  "listWorkspaceComments",
  "listVisitors",
]);

it("accepts page and limit on every list and returns the same page object", async () => {
  const harness = makeHarness();
  const doc = await getDoc(harness);
  const lists = API_OPS.filter(
    (operation) =>
      operation.method === "get" &&
      operation.operationId.startsWith("list") &&
      !STATIC_LISTS.has(operation.operationId) &&
      !VIEWS.has(operation.operationId),
  );
  expect(lists.length).toBeGreaterThan(10);
  for (const operation of lists) {
    const op = opDoc(doc, operation.operationId);
    const names = (op.parameters ?? []).filter((p) => p.in === "query").map((p) => p.name);
    expect(names, operation.operationId).toEqual(expect.arrayContaining(["page", "limit"]));
    const limit = required(op.parameters?.find((p) => p.name === "limit")).schema;
    expect(limit.maximum, operation.operationId).toBe(100);
    const schema = required(op.responses["200"]?.content?.["application/json"]).schema;
    const resolved = apiContract.resolve(doc, schema);
    expect(resolved.properties?.page, operation.operationId).toEqual({
      $ref: "#/components/schemas/Page",
    });
  }
});

it("pages lists that used to return everything, and still returns everything without page or limit", async () => {
  const harness = makeHarness();
  const { key } = await harness.user();
  for (let i = 0; i < 3; i++) {
    await harness.post("/api/api-keys", { key, json: { name: `k${i}` } });
  }
  const all = await harness.get("/api/api-keys", { key });
  expect(all.field("keys")).toHaveLength(4);
  expect(all.field("page")).toEqual({ total: 4, page: 1, limit: 4, pages: 1 });
  const paged = await harness.get("/api/api-keys?page=2&limit=3", { key });
  expect(paged.field("keys")).toHaveLength(1);
  expect(paged.field("page")).toEqual({ total: 4, page: 2, limit: 3, pages: 2 });
  expectError(await harness.get("/api/api-keys?limit=101", { key }), 400, "invalid_request");
  expectError(await harness.get("/api/sites?limit=0", { key }), 400, "invalid_request");
});
