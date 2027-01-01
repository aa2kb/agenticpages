/**
 * The API contract for every operation: error shape, auth, ownership, input limits, rate limits, idempotency,
 * request ids, paging and the OpenAPI document. Conventions: docs/features/api-conventions.md.
 */
import { expect } from "vitest";

import { createApi } from "../../lib/app";
import { listOperations } from "../../lib/helpers/list-operations";
import type { Harness } from "./harness";
import { apiContract } from "./read-contract";
import type { Doc } from "./read-contract";

export const OPERATIONS = listOperations(createApi());
export const API_OPS = OPERATIONS.filter((o) => o.path.startsWith("/api/"));

export const getDoc = async (harness: Harness): Promise<Doc> =>
  apiContract.parse((await harness.get("/api/openapi.json")).data);
export const opDoc = (doc: Doc, operationId: string): Doc["paths"][string][string] => {
  for (const item of Object.values(doc.paths)) {
    for (const op of Object.values(item)) if (op.operationId === operationId) return op;
  }
  throw new Error(`no ${operationId} in the document`);
};

export const expectError = (
  response: Awaited<ReturnType<Harness["call"]>>,
  status: number,
  code?: string,
): void => {
  expect(response.status).toBe(status);
  expect(response.data).toEqual({ error: response.field("error") });
  expect(response.field("error").code).toMatch(/^[a-z][a-z0-9_]*$/);
  if (code) expect(response.field("error").code).toBe(code);
  expect(response.field("error").message).toBeTypeOf("string");
  expect(response.field("error").requestId).toBe(response.headers.get("x-request-id"));
};

const placeholders: Record<string, string> = {
  id: "st_aaaaaaaaaaaaaaaa",
  version: "0",
  domainId: "dm_aaaaaaaaaaaaaaaa",
  shareId: "sh_aaaaaaaaaaaaaaaa",
  path: "index.html",
};
export const fill = (path: string, ids: Record<string, string> = {}): string =>
  path.replaceAll(/\{(\w+)\}/g, (_, name: string) => ids[name] ?? placeholders[name] ?? "x");
