import { defineScheduled } from "void";
import { createDb } from "../lib/helpers/db";
import { syncAnalytics } from "../lib/services/analytics";
import type { Bindings } from "../lib/types";

/** Nightly at 21:00 UTC (01:00 in Dubai): refreshes the weekly visitor numbers from Cloudflare. */
export const cron = "0 21 * * *";

export default defineScheduled(async (_controller, env) => {
  const bindings = env as unknown as Bindings;
  const run = await syncAnalytics(bindings, createDb(bindings.DB));
  console.log(`sync-analytics: ${run.processed} rows, ${run.updated} sites updated`);
});
