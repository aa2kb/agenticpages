import { sql } from "drizzle-orm";
import type { Context } from "hono";

import { pageViewDays, pageVisits, readerOpens, viewerDeviceDays } from "../../db/schema";
import type { Site, Workspace } from "../../db/schema";
import type { Db } from "../helpers/db";
import { sha256Hex } from "../helpers/hash";
import { clientIp } from "../helpers/ratelimit";
import { dimensions, privateRequest } from "../serve/measure";
import type { AppEnv } from "../types";
import type { Identity } from "./identify";
import { markFirstVisit } from "./mark-first-visit";

const day = (d = new Date()): string => d.toISOString().slice(0, 10);

async function visitorKey(c: Context<AppEnv>, today: string, who: Identity): Promise<string> {
  if (who.email !== null) return who.email;
  const hash = await sha256Hex(`${today}|${clientIp(c)}|${c.req.header("user-agent") ?? ""}`);
  return `anon:${hash.slice(0, 16)}`;
}
function timelineReader(site: Site, who: Identity): string | null {
  // Only signed-in readers of protected pages or page-specific invitation sessions get a personal timeline.
  return site.accessLevel !== "public" || (who.kind === "reader" && who.inviteSession)
    ? who.email
    : null;
}
async function countVisit(
  db: Pick<Db, "insert">,
  { siteId, email, now }: { siteId: string; email: string; now: Date },
): Promise<void> {
  await db
    .insert(pageVisits)
    .values({ siteId, email, views: 1, firstAt: now, lastAt: now })
    .onConflictDoUpdate({
      target: [pageVisits.siteId, pageVisits.email],
      set: { views: sql`${pageVisits.views} + 1`, lastAt: now },
    });
}

/** Record authorized viewer activity with workspace and request privacy controls. Without analytics, only a first visit. */

export async function track(
  c: Context<AppEnv>,
  site: Site,
  { ws, who }: { ws: Workspace | null; who: Identity },
): Promise<void> {
  const db = c.get("db");
  const now = new Date();
  if (privateRequest(c.req.raw)) return;
  const reader = timelineReader(site, who);
  if (!site.analyticsEnabled || (ws && !ws.analyticsEnabled)) {
    if (reader !== null && ws) await markFirstVisit(db, site, reader);
    return;
  }
  const { device, browser, platform } = dimensions(c.req.raw);
  const siteId = site.id;
  const today = day(now);

  const visitor = await visitorKey(c, today, who);
  await db.transaction(async (tx) => {
    await tx
      .insert(pageViewDays)
      .values({ siteId, day: today, visitor, known: Boolean(who.email), views: 1 })
      .onConflictDoUpdate({
        target: [pageViewDays.siteId, pageViewDays.day, pageViewDays.visitor],
        set: { views: sql`${pageViewDays.views} + 1` },
      });
    await tx
      .insert(viewerDeviceDays)
      .values({ siteId, day: today, device, views: 1 })
      .onConflictDoUpdate({
        target: [viewerDeviceDays.siteId, viewerDeviceDays.day, viewerDeviceDays.device],
        set: { views: sql`${viewerDeviceDays.views} + 1` },
      });
    if (who.email) await countVisit(tx, { siteId, email: who.email, now });
    if (reader) {
      await tx.insert(readerOpens).values({
        id: crypto.randomUUID(),
        siteId,
        reader,
        device,
        at: now.getTime(),
        version: site.activeVersion,
        ...(ws?.detailedAnalytics ? { browser, platform } : {}),
      });
    }
  });
}
