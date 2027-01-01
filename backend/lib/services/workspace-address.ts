import type { Site, Workspace } from "../../db/schema";
import type { Bindings } from "../types";
import { labelProblem } from "./label-problem";
import { workspaceViewerUrl } from "./workspace-viewer-url";

function covered(
  env: Bindings,
  workspace: Workspace | null,
  {
    suffix,
    siteSubdomain,
    workspaceSubdomain,
  }: { suffix: string | null; siteSubdomain: string; workspaceSubdomain: string | null },
): boolean {
  return Boolean(
    workspace &&
    suffix &&
    workspaceSubdomain &&
    !labelProblem(workspaceSubdomain, env) &&
    !labelProblem(siteSubdomain, env) &&
    env.WORKSPACE_HTTPS?.split(",").some((entry) => entry.trim() === `${workspace.id}:${suffix}`),
  );
}
/** Only promote DNS + certificate coverage verified by operations for this workspace and suffix. */
export function workspaceAddress(
  env: Bindings,
  site: Site,
  workspace: Workspace | null,
): {
  siteSubdomain: string;
  workspaceSubdomain: string | null;
  workspaceSiteUrl: string | null;
  workspaceSiteReady: boolean;
  subdomainChangeAllowedAt: string | null;
} {
  const workspaceSubdomain = workspace?.workspaceSubdomain ?? null;
  const subdomainChangeAllowedAt = site.subdomainChangeAllowedAt?.toISOString() ?? null;
  const siteSubdomain = site.siteSubdomain ?? site.subdomain;
  if (env.WORKSPACE_VIEWER === "1") {
    const workspaceSiteUrl = workspaceViewerUrl(env, site.subdomain, workspaceSubdomain);
    return {
      siteSubdomain,
      workspaceSubdomain,
      workspaceSiteUrl,
      workspaceSiteReady: Boolean(workspaceSiteUrl),
      subdomainChangeAllowedAt,
    };
  }
  const suffix = workspaceSubdomain && `${workspaceSubdomain}.${env.BASE_DOMAIN}`;
  const workspaceSiteUrl = suffix ? `https://${siteSubdomain}.${suffix}` : null;

  const workspaceSiteReady = covered(env, workspace, { suffix, siteSubdomain, workspaceSubdomain });
  return {
    siteSubdomain,
    workspaceSubdomain,
    workspaceSiteUrl,
    workspaceSiteReady,
    subdomainChangeAllowedAt,
  };
}
