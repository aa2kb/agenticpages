import { and, isNull, sql } from "drizzle-orm";

import { comments } from "../../db/schema";
import type { Db } from "../helpers/db";
import { notFound } from "../helpers/errors";
import type { Viewer } from "./comment-team";
import { visibleThread } from "./visible-thread";
import type { Thread } from "./visible-thread";

/** Reload one thread as the page's comment list shows it to this viewer. */
export async function threadOf(db: Db, viewer: Viewer, rootId: string): Promise<Thread> {
  const rows = await db
    .select()
    .from(comments)
    .where(
      and(
        isNull(comments.deletedAt),
        sql`(${comments.id} = ${rootId} or ${comments.parentId} = ${rootId})`,
      ),
    );
  const root = rows.find((row) => row.id === rootId);
  const thread =
    root &&
    visibleThread(
      viewer,
      root,
      rows.filter((row) => row !== root),
    );
  if (!thread) throw notFound("No such comment");
  return thread;
}
