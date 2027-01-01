import { describe, expect, it } from "vitest";

import { HttpError } from "./errors";
import { readFailureCode } from "./read-failure-code";

describe("the code of a failure", () => {
  it("is the error's own code", () => {
    expect(readFailureCode(new HttpError(503, "email_limit_reached", "Full"))).toBe(
      "email_limit_reached",
    );
  });

  it("is the code of the error it wraps", () => {
    const cause = Object.assign(new Error("duplicate key"), { code: "23505" });
    const wrapped = new Error("Failed query", { cause: new Error("Retry", { cause }) });
    expect(readFailureCode(wrapped)).toBe("23505");
  });

  it("is the class name when there is no usable code", () => {
    expect(readFailureCode(new TypeError("fetch failed for ann@example.com"))).toBe("TypeError");
    const unsafe = Object.assign(new RangeError("x"), { code: "ann@example.com" });
    expect(readFailureCode(unsafe)).toBe("RangeError");
  });

  it("is unknown for a value that is not an error", () => {
    expect(readFailureCode("ann@example.com")).toBe("unknown");
    expect(readFailureCode(null)).toBe("unknown");
  });

  it("ends for an error that wraps itself", () => {
    const error = new Error("loop");
    error.cause = error;
    expect(readFailureCode(error)).toBe("Error");
  });
});
