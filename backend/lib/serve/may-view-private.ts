import type { Site } from "../../db/schema";
import type { Db } from "../helpers/db";
import { atLeast, pageRole } from "../services/permissions";

/** Whether `email` may see a non-public page: the same roles as the app (shares, members, folders, domain). */
export async function mayViewPrivate(db: Db, site: Site, email: string): Promise<boolean> {
  return atLeast(await pageRole(db, site, { email: email.toLowerCase() }), "view");
}
