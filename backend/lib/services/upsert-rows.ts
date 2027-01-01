import { sql } from "drizzle-orm";

import { files } from "../../db/schema";
import type { Db } from "../helpers/db";
import { newId } from "../helpers/ids";
import type { StoredFile } from "./upload-limits";

/** Bound memory used by each parameterized insert. */
const ROWS_PER_INSERT = 12;

// Null means the bytes have not changed since creation (also the baseline for legacy rows).
export const modifiedOnOverwrite = sql`case when files.hash = excluded.hash then files.modified_at
  else greatest(excluded.created_at, coalesce(files.modified_at, files.created_at)) end`;

/** Insert or replace version file metadata by path. */
export async function upsertRows(db: Db, versionId: string, rows: StoredFile[]): Promise<void> {
  for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) {
    const chunk = rows.slice(i, i + ROWS_PER_INSERT);
    await db
      .insert(files)
      .values(
        chunk.map((row) => ({
          id: newId("fl"),
          versionId,
          path: row.path,
          hash: row.hash,
          size: row.size,
          contentType: row.contentType,
        })),
      )
      .onConflictDoUpdate({
        target: [files.versionId, files.path],
        set: {
          hash: sql`excluded.hash`,
          size: sql`excluded.size`,
          contentType: sql`excluded.content_type`,
          modifiedAt: modifiedOnOverwrite,
        },
      });
  }
}
