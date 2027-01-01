import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, count, countDistinct, eq, gte, isNull, sql } from "drizzle-orm";

import { comments, pageViewDays } from "../../db/schema";
import { getPageStats } from "../contracts/page-insights";
import type { Db } from "../helpers/db";
import { badRequest, HttpError } from "../helpers/errors";
import { decryptText, encryptText } from "../helpers/hash";
import type { z } from "../helpers/openapi";
import { requireRow } from "../helpers/require-row";
import { readersCursor } from "../services/readers-cursor";
import { requirePage } from "../services/sites";
import type { AppEnv } from "../types";
import { fillDays } from "./fill-days";
import { since } from "./insight-date";
import { recentReaders } from "./recent-readers";
import type { ReaderPosition } from "./recent-readers";

const DEFAULT_READER_LIMIT = 25;
const CURSOR_LIFETIME_MS = 900_000;
async function pageTraffic(
  db: Db,
  siteId: string,
  days: number,
): Promise<{
  days: number;
  totals: { comments: number; openComments: number; views: number; visitors: number };
  daily: { day: string; views: number; visitors: number }[];
}> {
  const period = and(eq(pageViewDays.siteId, siteId), gte(pageViewDays.day, since(days)));
  const [daily, [audience], [threads]] = await Promise.all([
    db
      .select({
        day: pageViewDays.day,
        views: sql<number>`sum(${pageViewDays.views})`,
        visitors: countDistinct(pageViewDays.visitor),
      })
      .from(pageViewDays)
      .where(period)
      .groupBy(pageViewDays.day),
    db
      .select({ visitors: countDistinct(pageViewDays.visitor) })
      .from(pageViewDays)
      .where(period),
    db
      .select({
        comments: count(),
        openComments: sql<number>`count(*) filter (where ${comments.parentId} is null and ${comments.resolvedAt} is null)`,
      })
      .from(comments)
      .where(and(eq(comments.siteId, siteId), isNull(comments.deletedAt))),
  ]);
  const totals = {
    views: daily.reduce((total, row) => total + row.views, 0),
    visitors: requireRow(audience).visitors,
    ...requireRow(threads),
  };
  return { days, totals, daily: fillDays(days, daily) };
}

async function readerPosition(
  secret: string,
  cursor: string | undefined,
  scope: { site: string; editor: string },
): Promise<ReaderPosition | undefined> {
  if (!cursor) return undefined;
  try {
    const data = readersCursor.parse(JSON.parse(await decryptText(secret, cursor)));
    if (data.site !== scope.site || data.editor !== scope.editor || data.expires <= Date.now()) {
      throw new Error("Cursor scope mismatch");
    }
    return { lastAt: new Date(data.lastAt), email: data.email };
  } catch {
    throw badRequest("Invalid or expired readers cursor");
  }
}
/** Register page traffic and paginated reader queries. */
export function registerPageStats(api: OpenAPIHono<AppEnv>): void {
  api.openapi(getPageStats, async (c) => {
    const { id } = c.req.valid("param");
    const query = c.req.valid("query");
    const days = Number(query.days ?? "30");
    const db = c.get("db");
    const { site } = await requirePage(c, id, "edit");
    if (query.section === "readers") {
      const secret = c.env.TOKEN_ENCRYPTION_KEY;
      if (!secret) throw new HttpError(503, "not_configured", "Reader pagination unavailable");
      const limit = query.limit ?? DEFAULT_READER_LIMIT;
      const scope = { t: "site-readers" as const, site: site.id, editor: c.get("user").id };
      const resume = await readerPosition(secret, query.cursor, scope);
      const recent = await recentReaders(db, site, { limit: limit + 1, resume });
      const last = recent[limit - 1];
      // A reader email is part of the sort key. Keep it out of URLs and request logs.
      const nextCursor =
        recent.length > limit && last
          ? await encryptText(
              secret,
              JSON.stringify({
                ...scope,
                lastAt: last.lastAt,
                email: last.email,
                expires: Date.now() + CURSOR_LIFETIME_MS,
              } satisfies z.infer<typeof readersCursor>),
            )
          : null;
      return c.json({ days, readers: recent.slice(0, limit), nextCursor }, 200);
    }
    if (query.cursor !== undefined || query.limit !== undefined) {
      throw badRequest("Paging requires section=readers");
    }
    if (query.section === "traffic") return c.json(await pageTraffic(db, site.id, days), 200);
    const [traffic, recent] = await Promise.all([
      pageTraffic(db, site.id, days),
      recentReaders(db, site, { limit: 50 }),
    ]);
    return c.json({ ...traffic, readers: recent }, 200);
  });
}
