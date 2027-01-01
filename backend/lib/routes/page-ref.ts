import type { Site } from "../../db/schema";
import { viewerUrl } from "../services/siteviews";
import type { AppEnv } from "../types";

/** Build the viewer link and display fields for an analytics row. */

export const pageRef = (
  env: AppEnv["Bindings"],
  site: Site,
  workspace: string | null,
): { id: string; name: string; subdomain: string; viewerUrl: string } => ({
  id: site.id,
  name: site.name,
  subdomain: site.subdomain,
  viewerUrl: viewerUrl(env, site, workspace),
});
