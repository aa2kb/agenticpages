import { disableAccount } from "../services/account-access";
import { verifyWebhook } from "@clerk/backend/webhooks";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { defineOp, jsonResponse } from "../helpers/openapi";
import { HttpError, badRequest } from "../helpers/errors";
import { OkSchema } from "../helpers/schemas";
import { upsertUser } from "../services/users";
import type { AppEnv } from "../types";

const clerkWebhook = defineOp({
  method: "post",
  path: "/api/webhooks/clerk",
  operationId: "receiveClerkWebhook",
  summary: "Clerk user events",
  description: "Keeps the user table in step with Clerk (created, updated, deleted). The Svix signature is checked.",
  tags: ["System"],
  access: "public",
  noCli: "Called by Clerk. Not an operation a person runs.",
  responses: { 200: jsonResponse(OkSchema) },
});

export function registerWebhooks(api: OpenAPIHono<AppEnv>) {
  api.openapi(clerkWebhook, async (c) => {
    if (!c.env.CLERK_WEBHOOK_SIGNING_SECRET) throw new HttpError(503, "not_configured", "Webhook signing secret is not set");
    let event;
    try {
      event = await verifyWebhook(c.req.raw, { signingSecret: c.env.CLERK_WEBHOOK_SIGNING_SECRET });
    } catch {
      throw badRequest("Invalid webhook signature", "invalid_signature");
    }
    const db = c.get("db");
    if (event.type === "user.deleted") {
      if (event.data.id) await disableAccount(db, event.data.id, "deleted");
    } else if (event.type === "user.created" || event.type === "user.updated") {
      const d = event.data;
      if (d.banned) {
        await disableAccount(db, d.id, "banned");
        return c.json({ ok: true as const }, 200);
      }
      const email = d.email_addresses?.find((e) => e.id === d.primary_email_address_id)?.email_address ?? d.email_addresses?.[0]?.email_address;
      if (email) await upsertUser(db, c.env, { clerkId: d.id, email, firstName: d.first_name, lastName: d.last_name, imageUrl: d.image_url });
    }
    return c.json({ ok: true as const }, 200);
  });
}
