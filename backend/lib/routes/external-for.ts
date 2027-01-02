import type { User } from "../../db/schema";
import type { Db } from "../helpers/db";
import { externalPages } from "../services/external-pages";
import type { ExternalPage } from "../services/external-pages";
import { isSharedView } from "../services/shared-views";

/** Pages of other workspaces belong to what is shared with the caller, never to what the caller shares. */
export async function externalFor(db: Db, user: User, view: string): Promise<ExternalPage[]> {
  return isSharedView(view) && view !== "shared-by-me" ? externalPages(db, user) : [];
}
