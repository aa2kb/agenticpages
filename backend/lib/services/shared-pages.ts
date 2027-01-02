import type { SQL } from "drizzle-orm";
import { and, eq, exists, isNull, ne, or } from "drizzle-orm";

import { siteShares, sites } from "../../db/schema";
import type { Db } from "../helpers/db";
import { isIn } from "../helpers/is-in";
import type { SharedScope } from "./shared-scope";
import { sharedSide } from "./shared-side";
import type { SharedView } from "./shared-views";

/** The pages of a sharing view. Workspace members can open every page that is not private. */
export function sharedPages(db: Db, scope: SharedScope, view: SharedView): SQL | undefined {
  const notPrivate = ne(sites.accessLevel, "private");
  const shares = db
    .select({ id: siteShares.id })
    .from(siteShares)
    .where(eq(siteShares.siteId, sites.id));
  const withMe = and(
    ne(sites.ownerId, scope.userId),
    or(notPrivate, isIn(sites.folderId, scope.opened), isIn(sites.id, scope.invited)),
  );
  const byMe = and(
    eq(sites.ownerId, scope.userId),
    or(notPrivate, exists(shares), isIn(sites.folderId, scope.openToOthers)),
  );
  return and(
    eq(sites.status, "active"),
    isNull(sites.archivedAt),
    sharedSide(view, { withMe, byMe }),
  );
}
