import { eq } from "drizzle-orm";
import type { Context } from "hono";

import { inviteMessages } from "../../db/schema";
import { sha256Hex } from "../helpers/hash";
import { randomSecret } from "../helpers/ids";
import { logFailure } from "../helpers/log-failure";
import { paused } from "../helpers/read-only";
import { dimensions, privateRequest } from "../serve/measure";
import type { AppEnv } from "../types";

const DAY = 86_400_000;
// Tie a redemption to exactly one send, even during a resend. Neither secret goes into the timeline.
const messageId = (hash: string): Promise<string> => sha256Hex(`invite-message:${hash}`);

/** Record an invitation before sending and return its delivery tracking hooks. */
export async function startMessage(
  c: Context<AppEnv>,
  shareId: string,
  hash: string,
  detailed: boolean,
): Promise<{ pixel: string | null; accepted: () => Promise<void> }> {
  const id = await messageId(hash);
  const key = detailed ? randomSecret() : null;
  const pixelHash = key ? await sha256Hex(key) : null;
  await c.get("db").insert(inviteMessages).values({ id, shareId, pixelHash, created: Date.now() });
  return {
    pixel: key ? new URL(`/api/reader/open.gif?key=${key}`, c.env.APP_URL).href : null,
    // The mail provider may fetch the image before acknowledging the send.
    accepted: async () => {
      await c
        .get("db")
        .update(inviteMessages)
        .set({ sentAt: Date.now() })
        .where(eq(inviteMessages.id, id));
    },
  };
}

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
    Uint8Array.from(atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"), (ch) =>
      ch.charCodeAt(0),
    ),
    200,
  );
}
