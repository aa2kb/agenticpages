import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { logFailure } from "./log-failure";
import { logUnlessMalformed } from "./log-unless-malformed";
import { startTrace } from "./start-trace";

const print = vi.spyOn(console, "log");

describe("a logged failure", () => {
  beforeEach(() => {
    print.mockReturnValue();
  });
  afterEach(() => {
    print.mockReset();
  });

  it("is one JSON line with the level, operation, code and trace ID, never the message", async () => {
    const error = new TypeError("https://example.com/secret-link");
    await startTrace(async () => Promise.reject(error).catch(logFailure("site.serve", "error")));
    expect(print).toHaveBeenCalledTimes(1);
    const line: unknown = JSON.parse(String(print.mock.calls[0]?.[0]));
    const expected = { code: "TypeError", level: "error", operation: "site.serve" };
    expect(line).toMatchObject(expected);
    expect(line).toHaveProperty("traceId", expect.stringMatching(/^trace_\w{20}$/u));
  });

  it("has no trace ID outside a request", () => {
    expect(logFailure("site.serve")(new Error("x"))).toBeNull();
    expect(print.mock.calls[0]?.[0]).toContain('"traceId":null');
  });

  it("stays quiet about malformed input, but not about our own errors", () => {
    expect(logUnlessMalformed("json.read_body")(new SyntaxError("Unexpected token"))).toBeNull();
    expect(print).not.toHaveBeenCalled();
    expect(logUnlessMalformed("json.read_body")(new TypeError("x"))).toBeNull();
    expect(print).toHaveBeenCalledTimes(1);
  });
});
