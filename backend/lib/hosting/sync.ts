import { logFailure } from "../helpers/log-failure";
import type { Bindings } from "../types";
import type { Route } from "./router";
import { validRoute } from "./router";

const RETRY_MS = 1100;
async function publishRoute(db: Bindings["DB"], kv: KVNamespace, host: string): Promise<void> {
  const records = await db.query<Route>(
    'SELECT workspaceid AS "workspaceId",driveid AS "driveId",siteid AS "siteId",mode,status,visibility FROM eligible_routes WHERE host=$1 LIMIT 2',
    [host],
  );
  const record = records.rows[0] ?? null;
  if (records.rows.length === 1 && validRoute(record)) {
    await kv.put(`host:${host}`, JSON.stringify(record));
  } else await kv.delete(`host:${host}`);
}
/** Synchronize published site routes with the hosting namespace. */
export async function syncRoutes(env: Bindings, now = Date.now()): Promise<void> {
  const kv = env.ROUTES;
  const db = env.DB;
  if (!kv || !env.PUBLISHED_SITES) return;
  const pending = await db.query<{ host: string }>(
    "SELECT host FROM route_sync WHERE pending=1 AND retry_at<=$1 AND owner IS NULL ORDER BY retry_at,host LIMIT 10",
    [now],
  );
  for (const { host } of pending.rows) {
    const lock = crypto.randomUUID();
    const result = await db.query(
      "UPDATE route_sync SET owner=$1 WHERE host=$2 AND owner IS NULL AND pending=1 AND retry_at<=$3",
      [lock, host, now],
    );
    if ((result.rowCount ?? 0) === 0) continue;
    try {
      const row = await db
        .query<{ revision: number }>("SELECT revision FROM route_sync WHERE host=$1 AND owner=$2", [
          host,
          lock,
        ])
        .then((r) => r.rows[0]);
      if (!row) continue;

      await publishRoute(db, kv, host);
      await db.query(
        "UPDATE route_sync SET owner=NULL,attempts=0,retry_at=$1,pending=CASE WHEN revision=$2 THEN 0 ELSE 1 END WHERE host=$3 AND owner=$4",
        [Math.max(now, Date.now()) + RETRY_MS, row.revision, host, lock],
      );
    } catch (error) {
      await db.query(
        "UPDATE route_sync SET owner=NULL, pending=1, retry_at=$1::bigint+least(900000,2000 << least(attempts,9)), attempts=attempts+1 WHERE host=$2 AND owner=$3",
        [Math.max(now, Date.now()), host, lock],
      );
      logFailure("routes.sync")(error);
    }
  }
}
