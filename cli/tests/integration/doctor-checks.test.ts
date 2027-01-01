import { describe, expect, it } from "vitest";

import { checkClock, checkNode } from "../../src/doctor";

describe("doctor checks", () => {
  it("needs Node.js 20 or newer", () => {
    expect(checkNode("20.0.0").status).toBe("ok");
    expect(checkNode("v26.1.0").status).toBe("ok");
    expect(checkNode("18.19.0").status).toBe("fail");
  });
  it("grades clock skew", () => {
    expect(checkClock(500).status).toBe("ok");
    expect(checkClock(-45_000)).toMatchObject({ status: "warn", detail: "45 s behind the server" });
    expect(checkClock(600_000).status).toBe("fail");
    expect(checkClock(null).status).toBe("warn");
  });
});
