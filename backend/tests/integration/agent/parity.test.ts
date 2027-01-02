/**
 * API and MCP parity. Every API operation that has a CLI command has an MCP tool with the same inputs, or a
 * reason in `lib/agent/without-tool.ts`. A new operation or input without one fails here.
 */
import { expect, it } from "vitest";

import { toolName } from "../../../lib/agent/tool-name";
import { INPUTS_WITHOUT_ARGUMENT, OPERATIONS_WITHOUT_TOOL } from "../../../lib/agent/without-tool";
import { toolOutput } from "../../agent/tool-output";
import { getDoc } from "../../support/contract-helpers";
import { makeHarness } from "../../support/harness";
import { mcp, rpc } from "../../support/mcp";
import { apiContract } from "../../support/read-contract";
import type { Doc } from "../../support/read-contract";

const MIN_REASON = 30;

type Operation = Doc["paths"][string][string];
type Arguments = ReadonlyMap<string, unknown>;
type Parity = {
  doc: Doc;
  operations: Map<string, Operation>;
  tools: Map<string, Arguments>;
};

/** The operations with a CLI command, and the arguments of each tool. */
async function readParity(): Promise<Parity> {
  const harness = makeHarness();
  const doc = await getDoc(harness);
  const listed = toolOutput.tools.parse((await mcp(harness, rpc("tools/list"))).data);
  const all = Object.values(doc.paths).flatMap((item) => Object.values(item));
  return {
    doc,
    operations: new Map(all.filter((op) => op["x-cli"]).map((op) => [op.operationId, op])),
    tools: new Map(
      listed.result.tools.map(({ inputSchema, name }) => [
        name,
        new Map(Object.entries(inputSchema.properties ?? {})),
      ]),
    ),
  };
}

/** The fixed values that a schema allows, as text. Empty when it takes any value. */
function choices(doc: Doc, input: unknown): string {
  return JSON.stringify(apiContract.resolve(doc, input).enum ?? []);
}

/** Every path, query and body field of an operation with its schema. */
function inputsOf(doc: Doc, operation: Operation): Map<string, unknown> {
  const body = operation.requestBody?.content["application/json"]?.schema;
  return new Map([
    ...(operation.parameters ?? [])
      .filter(({ in: place }) => place === "path" || place === "query")
      .map(({ name, schema }): [string, unknown] => [name, schema]),
    ...Object.entries(body === undefined ? {} : (apiContract.resolve(doc, body).properties ?? {})),
  ]);
}

const exceptions: ReadonlyMap<string, ReadonlyMap<string, string>> = new Map(
  Object.entries(INPUTS_WITHOUT_ARGUMENT).map(([id, fields]) => [
    id,
    new Map(Object.entries(fields)),
  ]),
);

it("gives every operation with a CLI command a tool or a reason, never both", async () => {
  const { operations, tools } = await readParity();
  const reasons = new Map(Object.entries(OPERATIONS_WITHOUT_TOOL));
  expect(operations.size).toBeGreaterThan(80);
  const wrong = [...operations.keys()].filter((id) => tools.has(toolName(id)) === reasons.has(id));
  expect(wrong).toEqual([]);
  expect([...reasons.keys()].filter((id) => !operations.has(id))).toEqual([]);
  for (const [id, reason] of reasons) expect(reason.length, id).toBeGreaterThan(MIN_REASON);
});

it("takes every path, query and body field as an argument, with the same choices", async () => {
  const { doc, operations, tools } = await readParity();
  const missing: string[] = [];
  const needless: string[] = [];
  for (const [id, operation] of operations) {
    const args = tools.get(toolName(id));
    if (args === undefined) continue;
    const excused = exceptions.get(id) ?? new Map<string, string>();
    for (const [field, schema] of inputsOf(doc, operation)) {
      const sameChoices = args.has(field) && choices(doc, schema) === choices(doc, args.get(field));
      if (!sameChoices && !excused.has(field)) missing.push(`${id}: ${field}`);
      if (sameChoices && excused.has(field)) needless.push(`${id}: ${field}`);
    }
  }
  expect(missing).toEqual([]);
  expect(needless).toEqual([]);
});

it("only excuses inputs that exist, each with a reason", async () => {
  const { doc, operations } = await readParity();
  for (const [id, fields] of exceptions) {
    const operation = operations.get(id);
    const inputs = operation === undefined ? new Map() : inputsOf(doc, operation);
    for (const [field, reason] of fields) {
      expect(inputs.has(field), `${id}: ${field}`).toBe(true);
      expect(reason.length, `${id}: ${field}`).toBeGreaterThan(MIN_REASON);
    }
  }
});
