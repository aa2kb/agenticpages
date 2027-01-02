import { and, eq, gt } from "drizzle-orm";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";

import type { Site } from "../../db/schema";
import { pageInvites, readers, siteShares } from "../../db/schema";
import { requireRow } from "../helpers/require-row";
import type { AppEnv } from "../types";
import { prefix } from "./invitation-cookie";
import { pageSessionDigest } from "./page-session-digest";

/** Resolve the reader identity associated with a current invitation. */
export async function invitedReader(
  c: Context<AppEnv>,
  site: Site,
): Promise<{
  kind: "reader";
  email: string;
  name: string | null;
  userId: null;
  epoch: number;
  expires: number;
  platformAdmin: false;
  inviteRole: "view" | "comment";
  inviteSession: string;
} | null> {
  const secret = getCookie(c, prefix(c) + site.id);
  if (!secret || site.archivedAt) return null;
  const inviteSession = await pageSessionDigest(secret);
  const [row] = await c
    .get("db")
    .select({ reader: readers, expires: pageInvites.sessionExpiresAt, role: siteShares.role })
    .from(pageInvites)
    .innerJoin(siteShares, eq(siteShares.id, pageInvites.shareId))
    .innerJoin(
      readers,
      and(eq(readers.email, siteShares.email), eq(readers.epoch, pageInvites.readerEpoch)),
    )
    .where(
      and(
        eq(pageInvites.sessionHash, inviteSession),
        eq(siteShares.siteId, site.id),
        gt(pageInvites.sessionExpiresAt, new Date()),
      ),
    );
  if (!row) return null;
  return {
    kind: "reader",
    email: row.reader.email,
    name: row.reader.name,
    userId: null,
    epoch: row.reader.epoch,
    expires: requireRow(row.expires).getTime(),
    platformAdmin: false,
    inviteRole: row.role,
    inviteSession,
  };
}
