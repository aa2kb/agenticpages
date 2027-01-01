import { publishReplies } from "../replies/publish";
import type { Ctx } from "../types";
/** Apply the default page and activation choice after all uploads finish. */
export async function finalizeVersion(
  ctx: Ctx,
  siteId: string,
  versionNumber: number,
): Promise<boolean> {
  const base = `/api/sites/${siteId}/versions/${versionNumber}`;
  const defaultPage = ctx.str("default-page");
  if (defaultPage) {
    await ctx.api.request("PUT", `${base}/default-page`, {
      check: publishReplies.acknowledgement,
      json: { defaultPage },
    });
  }

  let activated = false;
  if (ctx.bool("activate") !== false) {
    await ctx.api.request("PUT", `/api/sites/${siteId}/active-version`, {
      check: publishReplies.acknowledgement,
      json: { version: versionNumber },
    });
    activated = true;
  }
  return activated;
}
