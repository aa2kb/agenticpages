import { verifyWebhook } from "@clerk/backend/webhooks";
import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";

import { HttpError, badRequest } from "../helpers/errors";
import { defineOp, jsonResponse } from "../helpers/openapi";
import { readFailureCode } from "../helpers/read-failure-code";
import { OkSchema } from "../helpers/schemas";
import { writeLog } from "../helpers/write-log";
import { applyEvent } from "../services/clerk-sync";
import type { AppEnv } from "../types";

const clerkWebhook = defineOp({
  method: "post",
  path: "/api/webhooks/clerk",
  operationId: "receiveClerkWebhook",
  summary: "Clerk user events",
  description:
    "Keeps the user table in step with Clerk (created, updated, deleted). The Svix signature is checked.",
  tags: ["System"],
  access: "public",
  noCli: "Called by Clerk. Not an operation a person runs.",
  responses: { 200: jsonResponse(OkSchema) },
});

function webhookConfig(c: Context<AppEnv>): { signingSecret: string; instance: string } {
  const destination = new URL(c.req.url);
  if (destination.protocol !== "https:" || destination.origin !== new URL(c.env.APP_URL).origin) {
    throw badRequest("Invalid delivery address", "invalid_destination");
  }
  const { CLERK_WEBHOOK_SIGNING_SECRET: signingSecret, CLERK_INSTANCE_ID: instance } = c.env;
  if (!signingSecret || !instance) {
    throw new HttpError(503, "not_configured", "Account synchronization unavailable");
  }
  return { signingSecret, instance };
}
/** Register incoming webhook handlers. */
export function registerWebhooks(api: OpenAPIHono<AppEnv>): void {
  api.use(
    "/api/webhooks/clerk",
    bodyLimit({
      maxSize: 256 * 1024,
      onError: () => {
        throw new HttpError(413, "payload_too_large", "Account event too large");
      },
    }),
  );
  api.openapi(clerkWebhook, async (c) => {
    const { signingSecret, instance } = webhookConfig(c);
    let event;
    try {
      event = await verifyWebhook(c.req.raw, { signingSecret });
    } catch {
      throw badRequest("Invalid webhook signature", "invalid_signature");
    }
    const header = c.req.header("svix-id") ?? "";
    const id = /^[A-Za-z0-9_-]{1,100}$/.test(header) ? header : "invalid";
    const type = ["user.created", "user.updated", "user.deleted"].includes(event.type)
      ? event.type
      : "other";
    const delivery = { id, operation: "clerk.delivery", type };
    if (event.instance_id !== instance) {
      writeLog({ ...delivery, level: "warn", result: "wrong_instance" });
      throw badRequest("Unexpected account provider", "wrong_instance");
    }
    try {
      const result = await applyEvent(c.get("db"), c.env, {
        type,
        data: event.data,
        timestamp: event.timestamp,
      });
      writeLog({ ...delivery, level: "info", result });
      if (result === "absent") c.header("X-Clerk-Sync", "absent");
      return c.json({ ok: true as const }, 200);
    } catch (error) {
      writeLog({ ...delivery, code: readFailureCode(error), level: "warn", result: "failed" });
      if (error instanceof HttpError) throw error;
      throw new HttpError(503, "sync_unavailable", "Account update unavailable");
    }
  });
}
