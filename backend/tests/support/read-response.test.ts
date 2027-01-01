import { expect, it } from "vitest";
import { ZodError } from "zod";

import { apiContract } from "./read-contract";
import { readResponse } from "./read-response";

it("rejects a missing response, a missing API request ID and an invalid nested field", () => {
  expect(() => readResponse(null).field("site")).toThrow(TypeError);
  const error = { code: "invalid", message: "invalid input" };
  expect(() => readResponse({ error }).field("error")).toThrow(ZodError);
  const bad = { items: [{ type: 42 }], asOf: 1, nextCursor: null };
  expect(() => readResponse(bad).body("timeline")).toThrow(ZodError);
});

it("retains additional response fields for exact comparisons", () => {
  const error = { code: "invalid", message: "invalid input", requestId: "trace", extra: true };
  expect(readResponse({ error }).field("error")).toEqual(error);
});

it("rejects malformed operation descriptions before walking the API contract", () => {
  const invalid = {
    openapi: "3.1.0",
    info: {},
    servers: [],
    components: { schemas: {}, securitySchemes: {} },
    paths: { "/api/sites": { get: { operationId: false } } },
  };
  expect(() => apiContract.parse(invalid)).toThrow(ZodError);
});
