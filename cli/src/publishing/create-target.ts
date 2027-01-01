import { publishReplies } from "../replies/publish";
import { CliError } from "../types";
import type { Ctx } from "../types";
import type { Site } from "./find-site";
/** Create the missing site with the requested access level and location. */
export async function createTarget(
  ctx: Ctx,
  found: { name: string; subdomain: string | null },
): Promise<Site> {
  try {
    const result = await ctx.api.request("POST", "/api/sites", {
      check: publishReplies.site,
      json: {
        name: found.name,
        ...(found.subdomain ? { subdomain: found.subdomain } : {}),
        accessLevel: ctx.str("access"),
        folderId: ctx.str("folder"),
        kind: ctx.str("kind"),
        source: ctx.str("source") ?? "cli",
        workspaceId: ctx.str("workspace"),
      },
    });
    return result.site;
  } catch (error) {
    if (error instanceof CliError && error.code === "name_taken") {
      throw new CliError(error.message, {
        code: error.code,
        status: error.status,
        hint: "That address belongs to another site. To update a site of yours, pass its id or address with --site. To make a new one, pick another name.",
      });
    }
    throw error;
  }
}
