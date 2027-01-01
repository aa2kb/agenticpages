import type { OpenAPIHono } from "@hono/zod-openapi";

import { cover } from "../contracts/site-access";
import { notFound } from "../helpers/errors";
import { requireSiteAccess } from "../services/sites";
import type { AppEnv } from "../types";
import { registerCreateSite } from "./create-site";
import { registerSiteLists } from "./list-sites";
import { registerSiteAccess } from "./site-access";
import { registerSiteArchive } from "./site-archive";
import { registerSiteDetails } from "./site-details";
import { registerSiteSettings } from "./site-settings";

/** Register site management and listing routes. */
export function registerSites(api: OpenAPIHono<AppEnv>): void {
  api.openapi(cover, async (c) => {
    const site = await requireSiteAccess(c, c.req.valid("param").id, "edit");
    const object = await c.env.SITES.get(`covers/${site.id}.png`);
    if (!object) throw notFound("No cover");
    return c.body(object.body, 200, {
      "Content-Type": "image/png",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
  });

  registerCreateSite(api);
  registerSiteLists(api);
  registerSiteDetails(api);
  registerSiteSettings(api);
  registerSiteAccess(api);
  registerSiteArchive(api);
}
