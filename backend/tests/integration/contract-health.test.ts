import { afterEach, expect, it, vi } from "vitest";

import { makeHarness } from "../support/harness";

afterEach(() => vi.restoreAllMocks());
it("reports the deployed commit when known, and the API version otherwise", async () => {
  expect((await makeHarness({ GIT_SHA: "abc1234" }).call("GET", "/api/health")).data).toEqual({
    status: "ok",
    database: true,
    version: "abc1234",
    apiVersion: "1.0.0",
  });
  expect((await makeHarness().call("GET", "/api/health")).body("health").version).toBe("1.0.0");
});

it("answers 503 degraded when the database does not", async () => {
  const harness = makeHarness();
  harness.env.DB.query = () => {
    throw new Error("down");
  };
  const response = await harness.get("/api/health");
  expect(response.status).toBe(503);
  expect(response.data).toMatchObject({ status: "degraded", database: false });
});
it("answer 404 and 405 before the key check", async () => {
  const harness = makeHarness();
  const missing = await harness.get("/api/unknown");
  expect(missing.status).toBe(404);
  expect(missing.field("error").code).toBe("not_found");
  const wrong = await harness.patch("/api/health");
  expect(wrong.status).toBe(405);
  expect(wrong.headers.get("allow")).toContain("GET");
  const known = await harness.get("/api/sites");
  expect(known.status).toBe(401);
});
