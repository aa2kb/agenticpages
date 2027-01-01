import type { Site } from "../../db/schema";
import { notFound } from "../helpers/errors";
import type { Bindings } from "../types";
import { siteUrl } from "./sites";
import { workspaceViewerUrl } from "./subdomains";

/** Construct the viewer link for a site and workspace. */
export function viewerUrl(
  env: Pick<Bindings, "BASE_DOMAIN" | "WORKSPACE_VIEWER">,
  site: Pick<Site, "subdomain">,
  workspace?: string | null,
): string {
  if (env.WORKSPACE_VIEWER !== "1") return siteUrl(env, site);
  const url = workspaceViewerUrl(env, site.subdomain, workspace);
  if (!url) throw notFound("No such page");
  return url;
}
