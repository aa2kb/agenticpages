import { defineScheduled } from "void";

import { createDb, transaction, withDatabase } from "../lib/helpers/db";
import { logFailure } from "../lib/helpers/log-failure";
import { paused } from "../lib/helpers/read-only";
import { writeLog } from "../lib/helpers/write-log";
import { syncAnalytics } from "../lib/services/analytics";

/** Nightly at 21:00 UTC (01:00 in Dubai): refreshes the weekly visitor numbers from Cloudflare. */
export const cron = "0 21 * * *";

export default defineScheduled(async (_controller, env) =>
  withDatabase(env, async (bindings) => {
    if (paused(bindings)) return;
    const day = 86_400_000;
    await transaction(bindings.DB, async (client) => {
      const now = Date.now();
      await client.query("DELETE FROM invite_messages WHERE created < $1", [now - 30 * day]);
      await client.query("DELETE FROM reader_opens WHERE at < $1", [now - 30 * day]);
      await client.query("DELETE FROM viewer_device_days WHERE day < $1", [
        new Date(now - 90 * day).toISOString().slice(0, 10),
      ]);
      await client.query("DELETE FROM observations WHERE at < $1", [now - 90 * day]);
      await client.query(
        "UPDATE observations SET reader=NULL,browser_id=NULL,city=NULL,region=NULL WHERE at < $1 AND (reader IS NOT NULL OR browser_id IS NOT NULL OR city IS NOT NULL OR region IS NOT NULL)",
        [now - 30 * day],
      );
    }).catch(logFailure("analytics.retention"));
    const run = await syncAnalytics(bindings, createDb(bindings.DB));
    writeLog({
      level: "info",
      operation: "analytics.sync",
      processed: run.processed,
      updated: run.updated,
    });
  }),
);
