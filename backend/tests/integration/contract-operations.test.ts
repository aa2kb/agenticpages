import { afterEach, expect, it, vi } from "vitest";

import { OPERATIONS, getDoc } from "../support/contract-helpers";
import { makeHarness } from "../support/harness";
import type { Doc } from "../support/read-contract";
import { required } from "../support/required";
import { sortedCopy } from "../support/sorted-copy";

afterEach(() => vi.restoreAllMocks());
type Operation = Doc["paths"][string][string];
function securitySchemes(access: string): Record<string, string[]>[] {
  if (access === "public") return [];
  if (access === "service") return [{ serviceToken: [] }];
  return [{ apiKey: [] }, { session: [] }];
}
function checkOperation(path: string, op: Operation, declared: string[]): void {
  const id = op.operationId;
  expect(op.summary.length, id).toBeGreaterThan(3);
  expect(op.description.length, id).toBeGreaterThan(10);
  expect(op.tags.length, id).toBeGreaterThan(0);
  const params = sortedCopy(
    (op.parameters ?? []).filter((p) => p.in === "path").map((p) => p.name),
  );
  expect(params, id).toEqual(declared);
  const info = required(OPERATIONS.find((o) => o.operationId === id));
  expect(op.security, id).toEqual(securitySchemes(info.access));

  const samples = op["x-codeSamples"];
  expect(samples.find((s) => s.lang === "curl")?.source, id).toMatch(/^curl -X [A-Z]+ /);
  if (info.cli) {
    expect(samples.find((s) => s.lang === "Shell")?.source, id).toMatch(/^agenticpages /);
  }
  const json = op.requestBody?.content["application/json"];
  if (json) expect(json.example, id).toBeDefined();
  const ok = Object.entries(op.responses).find(([s]) => /^[23]/.test(s));
  expect(ok, id).toBeDefined();
  const okJson = required(ok)[1].content?.["application/json"];
  if (okJson) expect(okJson.example, id).toBeDefined();
  if (path.startsWith("/api/")) checkApiResponses(op, info.access, required(ok)[1]);
}
function checkApiResponses(
  op: Operation,
  access: string,
  success: Operation["responses"][string],
): void {
  const id = op.operationId;
  for (const statusCode of ["400", "429", "500"]) {
    expect(op.responses[statusCode], `${id} ${statusCode}`).toBeDefined();
  }
  if (access !== "public") {
    for (const statusCode of ["401", "403", "404"]) {
      expect(op.responses[statusCode], `${id} ${statusCode}`).toBeDefined();
    }
  }
  expect(success.headers?.["x-request-id"], id).toBeDefined();
}
it("documents every operation fully", async () => {
  const doc = await getDoc(makeHarness());
  const seen = new Set<string>();
  for (const [path, item] of Object.entries(doc.paths)) {
    const declared = sortedCopy([...path.matchAll(/\{(\w+)\}/g)].map((m) => required(m[1])));
    for (const [method, op] of Object.entries(item)) {
      const id = op.operationId;
      expect(id, `${method} ${path}`).toMatch(/./);
      expect(seen.has(id), id).toBe(false);
      seen.add(id);
      checkOperation(path, op, declared);
    }
  }
  expect(seen.size).toBe(OPERATIONS.length);
});
