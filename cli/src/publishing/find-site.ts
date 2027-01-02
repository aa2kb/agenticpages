import { basename } from "node:path";

import type { Result } from "../replies/check";
import { publishReplies } from "../replies/publish";
import { resolveSite } from "../resolve-site";
import { CliError, UsageError } from "../types";
import type { Ctx } from "../types";

export type Site = Result<typeof publishReplies.site>["site"];

/** A name publish may turn into a new site: the subdomain rule, never an id (st_...). */
const NEW_SITE_NAME = /^(?!st_)[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/;
async function siteDetails(ctx: Ctx, id: string): Promise<Site> {
  const reply = await ctx.api.request("GET", `/api/sites/${id}`, { check: publishReplies.site });
  return reply.site;
}
async function existingSite(ctx: Ctx, siteRef: string): Promise<Site | null> {
  try {
    const id = await resolveSite(ctx.api, siteRef, ctx.str("workspace"));
    return await siteDetails(ctx, id);
  } catch (error) {
    // Only a plain name can become a new site; an id (st_...) or an address must already exist.
    if (!(error instanceof CliError && error.code === "not_found" && NEW_SITE_NAME.test(siteRef))) {
      throw error;
    }
    return null;
  }
}
async function explicitSite(ctx: Ctx): Promise<Site | null> {
  // An explicit --name or --subdomain that already names one of your sites updates it, so the same command
  // can be run again. The folder name alone never picks an existing site: two "dist" folders must not collide.
  const explicit = (ctx.str("subdomain") ?? ctx.str("name"))?.trim();
  if (explicit) {
    const id = await resolveSite(ctx.api, explicit, ctx.str("workspace")).catch(
      (error: unknown) => {
        if (error instanceof CliError && error.code === "not_found") return null;
        throw error;
      },
    );
    if (id) return siteDetails(ctx, id);
  }
  return null;
}
function siteDefaults(
  ctx: Ctx,
  root: string,
  siteRef: string | undefined,
): { name: string; subdomain: string | null } {
  const name = (ctx.str("name") ?? siteRef ?? basename(root)).trim() || "site";
  const subdomain = siteRef ?? ctx.str("subdomain") ?? null;
  return { name, subdomain };
}
/** The site named by --site, or null with the name and address publish would create it with. Changes nothing. */
export async function findSite(
  ctx: Ctx,
  root: string,
): Promise<{ site: Site | null; name: string; subdomain: string | null }> {
  const siteRef = ctx.str("site");
  if (siteRef && ctx.has("subdomain")) {
    throw new UsageError(
      "Use either --site or --subdomain",
      "--site <name> updates that site, or creates it at <name> when you have no site of that name.",
    );
  }
  if (siteRef) {
    const site = await existingSite(ctx, siteRef);
    if (site) return { site, name: siteRef, subdomain: siteRef };
  }
  const { name, subdomain } = siteDefaults(ctx, root, siteRef);
  const site = siteRef ? null : await explicitSite(ctx);
  return { site, name, subdomain };
}
