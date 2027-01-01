import type { Context } from "hono";

import { sha256Hex } from "../helpers/hash";
import { logFailure } from "../helpers/log-failure";
import { paused } from "../helpers/read-only";
import { privateRequest } from "../serve/measure";
import type { AppEnv } from "../types";

const DAY = 86_400_000;

// The same transparent GIF for unknown, expired, revoked, blocked and already seen keys.
// No cookie or identity lookup, redirect, login token, email address or client metadata.
/** Return the tracking image and record eligible invitation opens. */
export async function invitationImage(c: Context<AppEnv>): Promise<Response> {
  const key = c.req.query("key");
  if (
    !paused(c.env) &&
    c.req.method === "GET" &&
    key &&
    /^[a-zA-Z0-9_-]{43}$/.test(key) &&
    !privateRequest(c.req.raw) &&
    new URL(c.req.url).origin === new URL(c.env.APP_URL).origin
  ) {
    const now = Date.now();
    await c.env.DB.query(
      `UPDATE invite_messages SET opened_at=$1, pixel_hash=NULL
      WHERE pixel_hash=$2 AND opened_at IS NULL AND created>=$3
      AND EXISTS (SELECT 1 FROM site_shares sh JOIN sites s ON s.id=sh.site_id JOIN workspaces w ON w.id=s.workspace_id
        WHERE sh.id=invite_messages.share_id AND s.status='active' AND s.archived_at IS NULL
          AND s.analytics_enabled=1 AND w.analytics_enabled=1 AND w.detailed_analytics=1)`,
      [now, await sha256Hex(key), now - 30 * DAY],
    ).catch(logFailure("page_invite.record_opened"));
  }
  c.header("Cache-Control", "private, no-store, max-age=0");
  c.header("Referrer-Policy", "no-referrer");
  c.header("Content-Type", "image/gif");
  return c.body(
    Uint8Array.from(
      atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"),
      (ch) => ch.codePointAt(0) ?? 0,
    ),
    200,
  );
}
