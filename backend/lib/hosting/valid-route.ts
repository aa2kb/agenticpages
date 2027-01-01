import { isRecord } from "../helpers/is-record";

export type Route = {
  workspaceId: string;
  driveId: string;
  siteId: string;
  mode: "spa" | "static";
  visibility: "public";
  status: "active";
};

/** Validate the identifiers in a public hosting route. */
export function validRoute(route: unknown): route is Route {
  return (
    isRecord(route) &&
    route.status === "active" &&
    route.visibility === "public" &&
    (route.mode === "spa" || route.mode === "static") &&
    [route.workspaceId, route.driveId, route.siteId].every(
      (v) => typeof v === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(v),
    )
  );
}
