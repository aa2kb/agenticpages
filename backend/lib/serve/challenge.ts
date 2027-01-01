import type { Site } from "../../db/schema";
import { observations } from "../../db/schema";
import type { Db } from "../helpers/db";
import { dimensions } from "./dimensions";
import { policy } from "./policy";

/** Record the start of a viewer challenge when measurement is enabled. */
export async function challenge(
  db: Db,
  site: Site,
  { req, id }: { req: Request; id: string },
): Promise<void> {
  if (!site.workspaceId || site.accessLevel === "public") return;
  const settings = await policy(db, site, req);
  if (!settings.detail) return;
  await db.insert(observations).values({
    id,
    kind: "auth",
    at: Date.now(),
    workspaceId: site.workspaceId,
    siteId: site.id,
    version: site.activeVersion,
    ...dimensions(req),
  });
}
