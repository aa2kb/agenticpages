import { and, eq, isNull, lte, or, sql } from "drizzle-orm";

import { sites, workspaces } from "../../db/schema";
import type { Site, Workspace } from "../../db/schema";
import type { Db } from "../helpers/db";
import { badRequest, conflict, HttpError, notFound } from "../helpers/errors";
import { isUniqueViolation } from "../helpers/is-unique-violation";
import { reservedExtra, routingProblem, siteNameProblem } from "../helpers/reserved";
import type { Bindings } from "../types";

const SITE_COOLDOWN_MS = 300_000;
const WORKSPACE_COOLDOWN_MS = 86_400_000;

/** Explain why a subdomain label cannot be used. */
export function labelProblem(label: string, env: Bindings): string | null {
  return routingProblem(label, reservedExtra(env));
}

function cooldown(deadline: Date, now: number): HttpError {
  const seconds = Math.ceil((deadline.getTime() - now) / 1000);
  return new HttpError(429, "subdomain_cooldown", {
    message: `You can change this subdomain again at ${deadline.toISOString()}.`,
    headers: { "Retry-After": String(seconds) },
  });
}

/** The columns to change. A key that is `undefined` stays as it is. */
export type Changes<T> = { [K in keyof T]?: T[K] | undefined };

/** Apply other settings in the same conditional write. Only a successful rename starts the timer. */
export async function updateAddress<T extends Site | Workspace>(
  db: Db,
  env: Bindings,
  current: T,
  changes: Changes<T>,
  confirmSubdomain?: string,
): Promise<T> {
  const isSite = "siteSubdomain" in current;
  const table = isSite ? sites : workspaces;
  const column = isSite ? sites.siteSubdomain : workspaces.workspaceSubdomain;
  const label =
    "siteSubdomain" in changes
      ? changes.siteSubdomain
      : "workspaceSubdomain" in changes
        ? changes.workspaceSubdomain
        : undefined;
  const before = isSite ? current.siteSubdomain : current.workspaceSubdomain;
  const now = Date.now();
  const deadline = current.subdomainChangeAllowedAt;
  if (label !== undefined && typeof label !== "string") {
    throw badRequest("A subdomain is required", "invalid_subdomain");
  }
  const rename = label !== undefined && label !== before;
  if (rename) {
    const problem = siteNameProblem(label, reservedExtra(env));
    if (problem) throw badRequest(problem, "invalid_subdomain");
    if (deadline && deadline.getTime() > now) throw cooldown(deadline, now);
    if (!isSite && confirmSubdomain !== label) {
      throw badRequest(
        "Confirm the new workspace label. Every page link will change and you must wait 24 hours to rename again.",
        "confirmation_required",
      );
    }
  }
  // Compare the stored name even for an idempotent PATCH so a stale retry cannot undo a concurrent edit.
  const guard = and(
    eq(table.id, current.id),
    rename && !isSite
      ? sql`not exists (select 1 from sites where subdomain=${label})
      and not exists (select 1 from domains where hostname=${`${label}.${env.BASE_DOMAIN}`})`
      : undefined,
    isSite ? eq(sites.status, "active") : undefined,
    label === undefined ? undefined : before === null ? isNull(column) : eq(column, before),
    rename
      ? or(
          isNull(table.subdomainChangeAllowedAt),
          lte(table.subdomainChangeAllowedAt, new Date(now)),
        )
      : undefined,
  );
  try {
    const [row] = await db
      .update(table)
      .set({
        ...changes,
        ...(rename
          ? {
              subdomainChangeAllowedAt: new Date(
                now + (isSite ? SITE_COOLDOWN_MS : WORKSPACE_COOLDOWN_MS),
              ),
            }
          : {}),
      })
      .where(guard)
      .returning();
    if (row) return { ...current, ...row };
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw conflict("That subdomain is already in use", "name_taken");
    }
    throw error;
  }
  const [latest] = await db
    .select({ until: table.subdomainChangeAllowedAt })
    .from(table)
    .where(eq(table.id, current.id));
  if (!latest) throw notFound();
  if (latest.until && latest.until.getTime() > now) throw cooldown(latest.until, now);
  if (rename && !isSite) throw conflict("That workspace address is unavailable", "name_taken");
  throw conflict("The address changed. Refresh and try again.");
}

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
  const siteSubdomain = site.siteSubdomain ?? site.subdomain;
  if (env.WORKSPACE_VIEWER === "1") {
    const workspaceSiteUrl = workspaceViewerUrl(env, site.subdomain, workspaceSubdomain);
    return {
      siteSubdomain,
      workspaceSubdomain,
      workspaceSiteUrl,
      workspaceSiteReady: Boolean(workspaceSiteUrl),
      subdomainChangeAllowedAt: site.subdomainChangeAllowedAt?.toISOString() ?? null,
    };
  }
  const suffix = workspaceSubdomain && `${workspaceSubdomain}.${env.BASE_DOMAIN}`;
  const workspaceSiteUrl = suffix ? `https://${siteSubdomain}.${suffix}` : null;
  const workspaceSiteReady = Boolean(
    workspace &&
    suffix &&
    workspaceSubdomain &&
    !labelProblem(workspaceSubdomain, env) &&
    !labelProblem(siteSubdomain, env) &&
    env.WORKSPACE_HTTPS?.split(",").some((entry) => entry.trim() === `${workspace.id}:${suffix}`),
  );
  return {
    siteSubdomain,
    workspaceSubdomain,
    workspaceSiteUrl,
    workspaceSiteReady,
    subdomainChangeAllowedAt: site.subdomainChangeAllowedAt?.toISOString() ?? null,
  };
}
