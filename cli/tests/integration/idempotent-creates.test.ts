import { describe, it, expect } from "vitest";

import { createApi } from "../../src/client";
import { check as shape } from "../../src/replies/check";

describe("idempotent creates", () => {
  it("matches exactly the server's Idempotency-Key operations", async () => {
    const { IDEMPOTENT_CREATES } = await import("../../src/client");
    const { IDEMPOTENT_OPERATIONS } = await import("../../../backend/lib/middleware/idempotency");
    const expected = new Set(IDEMPOTENT_OPERATIONS.map((operation) => String(operation.pattern)));
    expect(expected.size).toBe(IDEMPOTENT_OPERATIONS.length);
    expect(IDEMPOTENT_CREATES).toHaveLength(expected.size);
    expect(new Set(IDEMPOTENT_CREATES.map(String))).toEqual(expected);
  });

  it("retries a create after a 503 with the same Idempotency-Key", async () => {
    const seen: (string | null)[] = [];
    let attempt = 0;
    const io = {
      fetch: async (_u: string | URL | Request, init?: RequestInit) => {
        seen.push(new Headers(init?.headers).get("idempotency-key"));
        return ++attempt === 1
          ? new Response("{}", { status: 503 })
          : Response.json({ site: { id: "st_1" } }, { status: 201 });
      },
      sleep: async () => {},
      now: () => 0,
    };
    const api = createApi(io, { apiUrl: "https://example.test", key: "ap_x" });
    const out = await api.request("POST", "/api/sites", {
      check: shape.object({ site: shape.object({ id: shape.text }) }),
      json: { name: "a" },
    });
    expect(out.site.id).toBe("st_1");
    expect(seen).toHaveLength(2);
    expect(seen[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(seen[1]).toBe(seen[0]);
  });
});
