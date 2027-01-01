import { defineScheduled } from "void";

import { createDb, withDatabase } from "../lib/helpers/db";
import { paused } from "../lib/helpers/read-only";
import { writeLog } from "../lib/helpers/write-log";
import { syncRoutes } from "../lib/hosting/sync";
import { processPendingCerts } from "../lib/services/domains";

/** Every minute: moves custom domains that wait for DNS or a certificate one step forward. */
export const cron = "* * * * *";

export default defineScheduled(async (_controller, env) =>
  withDatabase(env, async (bindings) => {
    if (paused(bindings)) return;
    await syncRoutes(bindings);
    const run = await processPendingCerts({ env: bindings, db: createDb(bindings.DB) });
    if (run.processed) {
      writeLog({
        activated: run.activated,
        errors: run.errors.length,
        failed: run.failed,
        level: "info",
        operation: "domains.process_pending",
        processed: run.processed,
      });
    }
  }),
);
