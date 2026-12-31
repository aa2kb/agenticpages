import { paused } from "../lib/helpers/read-only";
import { defineScheduled } from "void";
import { createDb } from "../lib/helpers/db";
import { syncAnalytics } from "../lib/services/analytics";
import type { Bindings } from "../lib/types";

/** Nightly at 21:00 UTC (01:00 in Dubai): refreshes the weekly visitor numbers from Cloudflare. */
export const cron = "0 21 * * *";

export default defineScheduled(async (_controller, env) => {
  const bindings = env as unknown as Bindings;
  if (paused(bindings)) return;
  const day = 86400000;
  await bindings.DB.batch([
    bindings.DB.prepare("DELETE FROM invite_messages WHERE created < ?").bind(Date.now() - 30 * day),
    bindings.DB.prepare("DELETE FROM reader_opens WHERE at < ?").bind(Date.now() - 30 * day),
    bindings.DB.prepare("DELETE FROM viewer_device_days WHERE day < ?").bind(new Date(Date.now() - 90 * day).toISOString().slice(0, 10)),
    bindings.DB.prepare("DELETE FROM observations WHERE at < ?").bind(Date.now() - 90 * day),
    bindings.DB.prepare(
      "UPDATE observations SET reader=NULL,browser_id=NULL,city=NULL,region=NULL WHERE at < ? AND (reader IS NOT NULL OR browser_id IS NOT NULL OR city IS NOT NULL OR region IS NOT NULL)",
    ).bind(Date.now() - 30 * day),
  ]).catch(() => console.error("Visitor analytics retention failed"));
  const run = await syncAnalytics(bindings, createDb(bindings.DB));
  console.log(`sync-analytics: ${run.processed} rows, ${run.updated} sites updated`);
});
