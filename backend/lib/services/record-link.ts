import type { Context } from "hono";

import { dimensions, privateRequest } from "../serve/measure";
import type { AppEnv } from "../types";
import { messageId } from "./message-id";

/** Record the first eligible visit through an invitation link. */
export async function recordLink(c: Context<AppEnv>, hash: string, now: number): Promise<void> {
  if (privateRequest(c.req.raw)) return;
  await c.env.DB.query(
    `UPDATE invite_messages SET linked_at=$1, device=$2 WHERE id=$3 AND linked_at IS NULL
    AND EXISTS (SELECT 1 FROM site_shares sh JOIN sites s ON s.id=sh.site_id JOIN workspaces w ON w.id=s.workspace_id
      WHERE sh.id=invite_messages.share_id AND s.analytics_enabled=1 AND w.analytics_enabled=1)`,
    [now, dimensions(c.req.raw).device, await messageId(hash)],
  );
}
