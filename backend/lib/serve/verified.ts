import { and, eq, sql } from "drizzle-orm";

import { observations } from "../../db/schema";
import type { Db } from "../helpers/db";
import { privateRequest } from "./private-request";

/** Associate a completed viewer challenge with the verified address. */
export async function verified(
  db: Db,
  req: Request,
  { id, email }: { id: string; email: string },
): Promise<void> {
  if (privateRequest(req)) return;
  await db
    .update(observations)
    .set({ verified: Date.now(), reader: email, known: 1 })
    .where(
      and(
        eq(observations.id, id),
        eq(observations.kind, "auth"),
        sql`EXISTS (SELECT 1 FROM sites s JOIN workspaces w ON w.id=s.workspace_id
    WHERE s.id=observations.site_id AND s.workspace_id=observations.workspace_id AND s.access_level!='public' AND s.analytics_enabled=1 AND w.analytics_enabled=1 AND w.detailed_analytics=1)`,
      ),
    );
}
