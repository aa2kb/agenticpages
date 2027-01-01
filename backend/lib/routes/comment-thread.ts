import { and, isNull, sql } from "drizzle-orm";

import { comments } from "../../db/schema";
import type { Db } from "../helpers/db";
import { notFound } from "../helpers/errors";
import type { Viewer } from "./comment-team";
import { threadView } from "./thread-view";

/** Reload a thread with its replies ordered by creation time. */

export async function threadOf(
  db: Db,
  viewer: Viewer,
  rootId: string,
): Promise<ReturnType<typeof threadView>> {
  const rows = await db
    .select()
    .from(comments)
    .where(
      and(
        isNull(comments.deletedAt),
        sql`(${comments.id} = ${rootId} or ${comments.parentId} = ${rootId})`,
      ),
    );
  const root = rows.find((r) => r.id === rootId);
  if (!root) throw notFound("No such comment");
  return threadView(
    viewer,
    root,
    rows
      .filter((r) => r.parentId === rootId)
      .toSorted((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
  );
}
