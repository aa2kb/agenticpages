import { randomBytes, createHmac } from "node:crypto";

import { expect } from "vitest";

import { users } from "../../db/schema";
import type { User } from "../../db/schema";
import type { TestResponse, Harness } from "./harness";
import { makeHarness } from "./harness";

type EventOptions = { stale?: boolean; changed?: boolean; instance?: string; at?: number };
type ClerkFixture = Harness & {
  send: (type: string, data: object, options?: EventOptions) => Promise<number>;
  read: () => Promise<User[]>;
  exchange: () => Promise<TestResponse>;
};
const signingKey = randomBytes(32);
export const instance = "ins_synthetic";
export const path = "/api/webhooks/clerk";
export const now = Date.now();
export const missing = (): Response =>
  Response.json({ errors: [{ code: "resource_not_found" }] }, { status: 404 });
export const profile = (
  id: string,
  at = now,
): {
  id: string;
  primary_email_address_id: string;
  email_addresses: { id: string; email_address: string }[];
  first_name: string;
  last_name: string;
  image_url: null;
  updated_at: number;
  locked: boolean;
  banned: boolean;
} => ({
  id,
  primary_email_address_id: "main",
  email_addresses: [{ id: "main", email_address: "person1@example.com" }],
  first_name: "One",
  last_name: "Example",
  image_url: null,
  updated_at: at,
  locked: false,
  banned: false,
});

/** Authenticate local webhook deliveries using a fresh signing key. */
export function createClerkSyncFixture(): ClerkFixture {
  const harness = makeHarness({
    CLERK_INSTANCE_ID: instance,
    CLERK_SECRET_KEY: "fixture",
    CLERK_WEBHOOK_SIGNING_SECRET: `whsec_${signingKey.toString("base64")}`,
  });
  const submitRequest = async (
    type: string,
    data: object,

    options: EventOptions = {},
  ): Promise<number> => {
    const body = JSON.stringify({
      object: "event",
      instance_id: options.instance ?? instance,
      timestamp: options.at ?? now,
      type,
      data,
    });
    const ts = String(Math.floor(Date.now() / 1000) - (options.stale ? 360 : 0));
    const mac = createHmac("sha256", signingKey)
      .update(`msg_fixture.${ts}.${body}`)
      .digest("base64");
    const headers = {
      "svix-id": "msg_fixture",
      "svix-timestamp": ts,
      "svix-signature": `v1,${mac}`,
      "content-type": "application/json",
    };
    const response = await harness.post(path, {
      headers,
      body: body + (options.changed ? " " : ""),
    });
    if (response.status === 200) {
      expect(response.headers.get("x-clerk-sync")).toBe(
        "id" in data && data.id === "absent" ? "absent" : null,
      );
    }
    return response.status;
  };
  const readResource = async (): Promise<User[]> => harness.db.select().from(users);
  const exchange = (): Promise<TestResponse> =>
    harness.post("/api/session/exchange", { json: { token: "verified-test-session" } });
  return { ...harness, send: submitRequest, read: readResource, exchange };
}
