import { eq } from "drizzle-orm";

import { files, versions } from "../../db/schema";
import type { Version } from "../../db/schema";
import type { Db } from "../helpers/db";
import { detectDefaultPage } from "../helpers/paths";
import { requireRow } from "../helpers/require-row";

/** Picks a default page (index.html, first html, pdf, ppt) when the version has none. An existing choice is kept. */
export async function ensureDefaultPage(db: Db, version: Version): Promise<Version> {
  if (version.defaultPage) return version;
  const rows = await db
    .select({ path: files.path })
    .from(files)
    .where(eq(files.versionId, version.id));
  const detected = detectDefaultPage(rows.map((r) => r.path));
  if (!detected) return version;
  const [updated] = await db
    .update(versions)
    .set({ defaultPage: detected })
    .where(eq(versions.id, version.id))
    .returning();
  return requireRow(updated);
}
