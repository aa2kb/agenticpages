import { describe, expect, it } from "vitest";

import { createApi } from "../../src/client";
import { check as shape } from "../../src/replies/check";
import { backoff } from "../../src/transport/backoff";
import { parseRetryAfter } from "../../src/transport/parse-retry-after";
import { retryable } from "../../src/transport/retryable";
import { MAX_RETRIES } from "../../src/transport/send";
import { CliError, EXIT, UsageError, exitForStatus } from "../../src/types";
import { retryFixture } from "../support/retry-fixture";

describe("exit codes", () => {
  it("maps HTTP statuses to stable codes", () => {
    expect(EXIT).toEqual({ ok: 0, error: 1, usage: 2, auth: 3, notFound: 4 });
    expect([401, 403, 404, 409, 500, null].map((status) => exitForStatus(status))).toEqual([
      3, 3, 4, 1, 1, 1,
    ]);
    expect(new CliError("x", { status: 403 }).exit).toBe(3);
    expect(new CliError("x", { status: 404 }).exit).toBe(4);
    expect(new CliError("x", { status: 404, exit: 1 }).exit).toBe(1);
    expect(new UsageError("x").exit).toBe(2);
  });
});

describe("retries", () => {
  it("decides what may be sent again", () => {
    expect(retryable("POST", "standard", 429)).toBe(true);
    expect(retryable("POST", "standard", 503)).toBe(false);
    expect(retryable("POST", "standard", null)).toBe(false);
    expect(retryable("POST", "idempotent", 503)).toBe(true);
    expect(retryable("GET", "standard", 502)).toBe(true);
    expect(retryable("PUT", "standard", null)).toBe(true);
    expect(retryable("DELETE", "standard", 500)).toBe(true);
    expect(retryable("GET", "standard", 404)).toBe(false);
    expect(retryable("GET", "standard", 400)).toBe(false);
  });

  it("reads Retry-After as seconds or a date, and backs off exponentially", () => {
    expect(parseRetryAfter("7", 0)).toBe(7000);
    expect(parseRetryAfter(new Date(10_000).toUTCString(), 4000)).toBe(6000);
    expect(parseRetryAfter("soon", 0)).toBeNull();
    expect(parseRetryAfter(null, 0)).toBeNull();
    expect([0, 1, 2, 3].map((n) => backoff(n, () => 0.5))).toEqual([500, 1000, 2000, 4000]);
    expect(backoff(0, () => 0)).toBe(375);
    expect(backoff(0, () => 1)).toBe(625);
  });

  it("immediately reports maintenance even on idempotent writes", async () => {
    let calls = 0;
    const message = "AgenticPages is temporarily read-only for maintenance.";
    const api = createApi(
      {
        now: Date.now,
        sleep: async () => {
          throw new Error("Unexpected retry");
        },
        fetch: async () => {
          calls++;
          return Response.json(
            { error: { code: "read_only", message } },
            { status: 503, headers: { "Retry-After": "60" } },
          );
        },
      },
      { apiUrl: "https://api.test", key: "ap_k" },
    );
    await expect(
      api.request("POST", "/api/api-keys", { check: shape.record, json: {} }),
    ).rejects.toMatchObject({
      status: 503,
      message,
      code: "read_only",
    });
    expect(calls).toBe(1);
  });
});
it("retries 429 on any method and honours Retry-After", async () => {
  const fixture = retryFixture([{ status: 429, headers: { "retry-after": "2" } }, 200]);
  expect(
    await fixture.api.request("POST", "/api/sites", { check: shape.record, json: {} }),
  ).toEqual({
    ok: true,
  });
  expect(fixture.calls).toHaveLength(2);
  expect(fixture.waits).toEqual([2000]);
  expect(fixture.notes[0]).toContain("Rate limited; retrying in 2.0 s (1/4)");
});

it("does not wait for a Retry-After over a minute: the error says when to try again", async () => {
  const fixture = retryFixture([{ status: 429, headers: { "retry-after": "120" } }]);
  const err = await fixture.api
    .request("GET", "/api/sites", { check: shape.record })
    .catch((error: unknown) => error);
  expect(err).toBeInstanceOf(CliError);
  expect(err).toHaveProperty("hint", expect.stringContaining("Try again in 120 s"));
  expect(fixture.waits).toEqual([]);
});

it("retries 5xx and network errors only when sending twice is safe", async () => {
  const post = retryFixture([503]);
  await expect(
    post.api.request("POST", "/api/sites/st_1/shares", { check: shape.record, json: {} }),
  ).rejects.toMatchObject({ status: 503, exit: 1 });
  expect(post.calls).toHaveLength(1);

  const marked = retryFixture([503, 200]);
  await marked.api.request("POST", "/x/presign", {
    check: shape.record,
    json: {},
    idempotent: true,
  });
  expect(marked.calls).toHaveLength(2);

  const get = retryFixture(["network", 502, 200]);
  expect(await get.api.request("GET", "/api/sites", { check: shape.record })).toEqual({
    ok: true,
  });
  expect(get.waits).toEqual([500, 1000]);

  const down = retryFixture([500, 500, 500, 500, 500, 500]);
  await expect(
    down.api.request("GET", "/api/sites", { check: shape.record }),
  ).rejects.toMatchObject({ status: 500 });
  expect(down.calls).toHaveLength(MAX_RETRIES + 1);
});

it("does not retry client errors", async () => {
  const fixture = retryFixture([404]);
  await expect(
    fixture.api.request("GET", "/api/sites/st_1", { check: shape.record }),
  ).rejects.toMatchObject({
    status: 404,
    exit: 4,
  });
  expect(fixture.calls).toHaveLength(1);
});

it("retries uploads to signed links too", async () => {
  const fixture = retryFixture([503, 200]);
  const res = await fixture.api.external("https://files.test/put", { method: "PUT", body: "x" });
  expect(res.status).toBe(200);
  expect(fixture.calls).toEqual(["PUT https://files.test/put", "PUT https://files.test/put"]);
});
