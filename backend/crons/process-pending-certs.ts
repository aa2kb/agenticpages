import { paused } from "../lib/helpers/read-only";
import { syncRoutes } from "../lib/hosting/sync";
import { defineScheduled } from "void";
import { createDb } from "../lib/helpers/db";
import { processPendingCerts } from "../lib/services/domains";
import type { Bindings } from "../lib/types";

/** Every minute: moves custom domains that wait for DNS or a certificate one step forward. */
export const cron = "* * * * *";

export default defineScheduled(async (_controller, env) => {
  const bindings = env as unknown as Bindings;
  if (paused(bindings)) return;
  await syncRoutes(bindings);
  const run = await processPendingCerts({ env: bindings, db: createDb(bindings.DB) });
  if (run.processed) console.log(`process-pending-certs: ${run.processed} checked, ${run.activated} active, ${run.failed} failed, ${run.errors.length} errors`);
});
