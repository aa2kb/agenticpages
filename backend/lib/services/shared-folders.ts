import type { SQL } from "drizzle-orm";
import { and, eq, ne } from "drizzle-orm";

import { folders } from "../../db/schema";
import { isIn } from "../helpers/is-in";
import type { SharedScope } from "./shared-scope";
import { sharedSide } from "./shared-side";
import type { SharedView } from "./shared-views";

/** The folders and drives of a sharing view, nested folders included. */
export function sharedFolders(scope: SharedScope, view: SharedView): SQL | undefined {
  return sharedSide(view, {
    withMe: and(ne(folders.ownerId, scope.userId), isIn(folders.id, scope.opened)),
    byMe: and(eq(folders.ownerId, scope.userId), isIn(folders.id, scope.openToOthers)),
  });
}
