/**
 * API and CLI parity. Every API operation names its CLI command (`cli`) or says why it has none (`noCli`),
 * and every CLI command lists the operations it calls. A new endpoint without a command fails here.
 */
import { describe, expect, it } from "vitest";

import { COMMANDS } from "../../../cli/src/commands";
import { createApi } from "../../lib/app";
import { listOperations } from "../../lib/helpers/list-operations";
import { makeHarness } from "../support/harness";
import { apiContract } from "../support/read-contract";

const OPERATIONS = listOperations(createApi());
const byPath: ReadonlyMap<string, (typeof COMMANDS)[number]> = new Map(
  COMMANDS.map((c) => [c.path, c]),
);
const opIds: ReadonlySet<string> = new Set(OPERATIONS.map((o) => o.operationId));

describe("API and CLI parity", () => {
  it("has operations and commands", () => {
    expect(OPERATIONS.length).toBeGreaterThan(40);
    expect(COMMANDS.length).toBeGreaterThan(40);
  });

  it("has no duplicate operations or commands", () => {
    expect(opIds.size).toBe(OPERATIONS.length);
    expect(byPath.size).toBe(COMMANDS.length);
  });

  it("gives every operation with a cli value a command that calls it", () => {
    const missing = OPERATIONS.filter((o) => o.cli).filter(
      (o) => !byPath.get(o.cli!)?.ops.includes(o.operationId),
    );
    expect(missing.map((o) => `${o.operationId} -> ${o.cli}`)).toEqual([]);
  });

  it("gives every operation without a command a reason", () => {
    const bad = OPERATIONS.filter((o) => !o.cli && !(o.noCli && o.noCli.trim().length > 10));
    expect(bad.map((o) => o.operationId)).toEqual([]);
  });

  it("only lists operations that exist", () => {
    const unknown = COMMANDS.flatMap((c) =>
      c.ops.filter((id) => !opIds.has(id)).map((id) => `${c.path}: ${id}`),
    );
    expect(unknown).toEqual([]);
  });

  it("maps every command to at least one operation unless it is local or composite", () => {
    const empty = COMMANDS.filter((c) => c.ops.length === 0 && !c.composite).map((c) => c.path);
    expect(empty).toEqual([]);
  });
});
describe("command documentation", () => {
  it("documents every command: summary, flags, arguments and an example that runs it", () => {
    for (const c of COMMANDS) {
      expect(c.summary.length, c.path).toBeGreaterThan(5);
      expect(Array.isArray(c.flags), c.path).toBe(true);
      for (const flag of c.flags) {
        expect(flag.description.length, `${c.path} --${flag.name}`).toBeGreaterThan(3);
      }
      for (const argument of c.args) {
        expect(argument.description.length, `${c.path} <${argument.name}>`).toBeGreaterThan(3);
      }
      expect(c.examples.length, c.path).toBeGreaterThan(0);
      for (const example of c.examples) {
        expect(example.startsWith(`agenticpages ${c.path}`), `${c.path}: ${example}`).toBe(true);
      }
    }
  });

  it("publishes x-cli in the OpenAPI document for every operation with a command", async () => {
    const harness = makeHarness();
    const { status, data } = await harness.call("GET", "/api/openapi.json");
    expect(status).toBe(200);
    const seen = new Map<string, string>();
    for (const item of Object.values(apiContract.parse(data).paths)) {
      for (const op of Object.values(item)) {
        if (op.operationId && op["x-cli"]) seen.set(op.operationId, op["x-cli"]);
      }
    }
    for (const operation of OPERATIONS.filter((x) => x.cli)) {
      expect(seen.get(operation.operationId), operation.operationId).toBe(operation.cli);
    }
  });
});
