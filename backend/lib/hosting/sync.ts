import { validRoute, type Route } from "./router";
import type { Bindings } from "../types";

export async function syncRoutes(env: Bindings, now = Date.now()) {
  const kv = env.ROUTES,
    db = env.DB;
  if (!kv || !env.PUBLISHED_SITES) return;
  const rows = await db
    .prepare("SELECT host FROM route_sync WHERE pending=1 AND retry_at<=? AND owner IS NULL ORDER BY retry_at,host LIMIT 10")
    .bind(now)
    .all<{ host: string }>();
  for (const { host } of rows.results) {
    const lock = crypto.randomUUID();
    const result = await db
      .prepare("UPDATE route_sync SET owner=? WHERE host=? AND owner IS NULL AND pending=1 AND retry_at<=?")
      .bind(lock, host, now)
      .run();
    if (!result.meta.changes) continue;
    try {
      const row = await db.prepare("SELECT revision FROM route_sync WHERE host=? AND owner=?").bind(host, lock).first<{ revision: number }>();
      if (!row) continue;
      const records = await db
        .prepare("SELECT workspaceId,driveId,siteId,mode,status,visibility FROM eligible_routes WHERE host=? LIMIT 2")
        .bind(host)
        .all<Route>();
      const record = records.results[0] ?? null;
      if (records.results.length === 1 && validRoute(record)) await kv.put("host:" + host, JSON.stringify(record));
      else await kv.delete("host:" + host);
      await db
        .prepare(
          "UPDATE route_sync SET owner=NULL,attempts=0,retry_at=?,pending=CASE WHEN revision=? THEN 0 ELSE 1 END WHERE host=? AND owner=?",
        )
        .bind(Math.max(now, Date.now()) + 1100, row.revision, host, lock)
        .run();
    } catch {
      await db
        .prepare(
          "UPDATE route_sync SET owner=NULL, pending=1, retry_at=?+min(900000,2000 << min(attempts,9)), attempts=attempts+1 WHERE host=? AND owner=?",
        )
        .bind(Math.max(now, Date.now()), host, lock)
        .run();
      console.warn("Route synchronization deferred");
    }
  }
}
