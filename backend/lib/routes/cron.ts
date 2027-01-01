import type { OpenAPIHono } from "@hono/zod-openapi";

import { defineOp, jsonResponse, z } from "../helpers/openapi";
import { requireService } from "../middleware/auth";
import { syncAnalytics } from "../services/analytics";
import { processPendingCerts } from "../services/domains";
import type { AppEnv } from "../types";

const syncOp = defineOp({
  method: "post",
  path: "/api/cron/sync-analytics",
  operationId: "cronSyncAnalytics",
  summary: "Update visitor numbers",
  tags: ["System"],
  access: "service",
  description:
    "Reads the latest page views from Cloudflare and stores weekly numbers. `weeks` (1 to 12, default 2) reaches further back to fill gaps.",
  noCli: "System endpoint called by the scheduler with the service token",
  request: { query: z.object({ weeks: z.coerce.number().int().min(1).max(12).optional() }) },
  responses: {
    200: jsonResponse(
      z
        .object({ processed: z.number().int(), updated: z.number().int(), weeks: z.number().int() })
        .openapi("AnalyticsSyncResult"),
    ),
  },
});

const certResult = z
  .object({
    processed: z.number().int(),
    activated: z.number().int(),
    failed: z.number().int(),
    errors: z.array(z.string()),
  })
  .openapi("CertRunResult");
const certsOp = defineOp({
  method: "post",
  path: "/api/cron/process-pending-certs",
  operationId: "cronProcessPendingCerts",
  summary: "Check custom domains waiting for a certificate",
  tags: ["System"],
  access: "service",
  noCli: "System endpoint called by the scheduler with the service token",
  responses: {
    200: jsonResponse(certResult),
  },
});

/** Register analytics and certificate jobs behind service authentication. */

export function registerCron(api: OpenAPIHono<AppEnv>): void {
  api.use("/api/cron/*", requireService);

  api.openapi(syncOp, async (c) =>
    c.json(await syncAnalytics(c.env, c.get("db"), { weeks: c.req.valid("query").weeks }), 200),
  );
  api.openapi(certsOp, async (c) =>
    c.json(await processPendingCerts({ env: c.env, db: c.get("db") }), 200),
  );
}
