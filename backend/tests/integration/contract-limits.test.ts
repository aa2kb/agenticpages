import { afterEach, expect, it, vi } from "vitest";

import { getDoc } from "../support/contract-helpers";
import { makeHarness } from "../support/harness";
import { apiContract } from "../support/read-contract";

afterEach(() => vi.restoreAllMocks());
it("caps every string and list a request can send", async () => {
  const harness = makeHarness();
  const doc = await getDoc(harness);
  const open: string[] = [];
  const walk = (input: unknown, where: string, depth = 0): void => {
    if (depth > 10) return;
    const schema = apiContract.resolve(doc, input);
    for (const value of [
      ...(schema.anyOf ?? []),
      ...(schema.oneOf ?? []),
      ...(schema.allOf ?? []),
    ]) {
      walk(value, where, depth + 1);
    }
    checkLimits(schema, where, open);
    for (const [itemKey, value] of Object.entries(schema.properties ?? {})) {
      walk(value, `${where}.${itemKey}`, depth + 1);
    }
    if (schema.items != null) walk(schema.items, `${where}[]`, depth + 1);
  };
  for (const item of Object.values(doc.paths)) {
    for (const op of Object.values(item)) {
      if (!op.operationId) continue;
      for (const parameter of op.parameters ?? []) {
        walk(parameter.schema, `${op.operationId} ${parameter.in}:${parameter.name}`);
      }
      for (const [type, media] of Object.entries(op.requestBody?.content ?? {})) {
        walk(media.schema, `${op.operationId} ${type}`);
      }
    }
  }
  expect(open).toEqual([]);
});

function checkLimits(
  schema: ReturnType<typeof apiContract.resolve>,
  where: string,
  open: string[],
): void {
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  if (
    types.includes("string") &&
    schema.maxLength === undefined &&
    !schema.enum &&
    schema.const === undefined &&
    schema.format !== "binary"
  ) {
    open.push(where);
  }
  if (types.includes("array") && schema.maxItems === undefined) open.push(`${where} (list)`);
}
