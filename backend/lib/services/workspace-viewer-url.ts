import { reservedExtra, routingProblem } from "../helpers/reserved";
import type { Bindings } from "../types";

/** The globally unique public ID stays the same in the viewer path and the isolated source hostname. */
export function workspaceViewerUrl(
  env: Pick<Bindings, "BASE_DOMAIN" | "WORKSPACE_VIEWER">,
  label: string,
  workspace?: string | null,
): string | null {
  if (
    env.WORKSPACE_VIEWER !== "1" ||
    !workspace ||
    routingProblem(workspace, reservedExtra(env)) ||
    routingProblem(label)
  ) {
    return null;
  }
  return `https://${workspace}.${env.BASE_DOMAIN}/${label}`;
}
