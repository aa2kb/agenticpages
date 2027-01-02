import type { Workspace } from "../../db/schema";
import { badRequest, forbidden } from "../helpers/errors";

/** Refuse an audience that the workspace has turned off, for a new page and for a changed one. */
export function checkWorkspacePolicy(ws: Workspace, accessLevel: string | undefined): void {
  if (!ws.clientAccess && (accessLevel === "public" || accessLevel === "gated")) {
    throw forbidden(
      "Client access is off in this workspace: pages can't be public or open to any email",
    );
  }
  if (accessLevel === "domain" && !(ws.domainVerifiedAt && ws.domainSharing)) {
    throw badRequest(
      "Verify the workspace's domain and turn on domain sharing first",
      "domain_sharing_off",
    );
  }
}
