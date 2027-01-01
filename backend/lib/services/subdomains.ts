import { and, eq, isNull, lte, or, sql } from "drizzle-orm";

import type { Site, Workspace } from "../../db/schema";
import { sites, workspaces } from "../../db/schema";
import type { Db } from "../helpers/db";
import { badRequest, conflict, HttpError, notFound } from "../helpers/errors";
import { isUniqueViolation } from "../helpers/is-unique-violation";
import { reservedExtra, siteNameProblem } from "../helpers/reserved";
import type { Bindings } from "../types";

const SITE_COOLDOWN_MS = 300_000;
const WORKSPACE_COOLDOWN_MS = 86_400_000;

function cooldown(deadline: Date, now: number): HttpError {
  const seconds = Math.ceil((deadline.getTime() - now) / 1000);
  return new HttpError(429, "subdomain_cooldown", {
    message: `You can change this subdomain again at ${deadline.toISOString()}.`,
    headers: { "Retry-After": String(seconds) },
  });
}

/** The columns to change. A key that is `undefined` stays as it is. */
export type Changes<T> = { [K in keyof T]?: T[K] | undefined };

function newLabel<T extends Site | Workspace>(changes: Changes<T>): string | undefined {
  let label;
  if ("siteSubdomain" in changes) label = changes.siteSubdomain;
  else if ("workspaceSubdomain" in changes) label = changes.workspaceSubdomain;
  if (label !== undefined && typeof label !== "string") {
    throw badRequest("A subdomain is required", "invalid_subdomain");
  }

  return label;
}
function verifyLabel(
  env: Bindings,
  label: string,
  {
    current,
    now,
    confirmSubdomain,
  }: { current: Site | Workspace; now: number; confirmSubdomain: string | undefined },
): void {
  const isSite = "siteSubdomain" in current;
  const deadline = current.subdomainChangeAllowedAt;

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

type Edit = {
  current: Site | Workspace;
  now: number;
  rename: boolean;
  label: string | undefined;
  before: string | null;
};
function addressGuard(
  env: Bindings,
  { current, now, rename, label, before }: Edit,
): ReturnType<typeof and> {
  const isSite = "siteSubdomain" in current;
  const table = isSite ? sites : workspaces;
  const column = isSite ? sites.siteSubdomain : workspaces.workspaceSubdomain;

  const priorLabel = before === null ? isNull(column) : eq(column, before);
  // Compare the stored name even for an idempotent PATCH so a stale retry cannot undo a concurrent edit.
  const guard = and(
    eq(table.id, current.id),
    rename && !isSite
      ? sql`not exists (select 1 from sites where subdomain=${label})
      and not exists (select 1 from domains where hostname=${`${label}.${env.BASE_DOMAIN}`})`
      : undefined,
    isSite ? eq(sites.status, "active") : undefined,
    label === undefined ? undefined : priorLabel,
    rename
      ? or(
          isNull(table.subdomainChangeAllowedAt),
          lte(table.subdomainChangeAllowedAt, new Date(now)),
        )
      : undefined,
  );

  return guard;
}
async function failedWrite(db: Db, { current, now, rename }: Edit): Promise<never> {
  const isSite = "siteSubdomain" in current;
  const table = isSite ? sites : workspaces;

  const [latest] = await db
    .select({ until: table.subdomainChangeAllowedAt })
    .from(table)
    .where(eq(table.id, current.id));
  if (!latest) throw notFound();
  if (latest.until && latest.until.getTime() > now) throw cooldown(latest.until, now);
  if (rename && !isSite) throw conflict("That workspace address is unavailable", "name_taken");
  throw conflict("The address changed. Refresh and try again.");
}

/** Apply other settings in the same conditional write. Only a successful rename starts the timer. */
export async function updateAddress<T extends Site | Workspace>(
  db: Db,
  env: Bindings,

  {
    current,
    changes,
    confirmSubdomain,
  }: { current: T; changes: Changes<T>; confirmSubdomain?: string | undefined },
): Promise<T> {
  const isSite = "siteSubdomain" in current;
  const table = isSite ? sites : workspaces;

  const label = newLabel(changes);
  const before = isSite ? current.siteSubdomain : current.workspaceSubdomain;
  const now = Date.now();

  const rename = label !== undefined && label !== before;

  if (rename) verifyLabel(env, label, { current, now, confirmSubdomain });
  const edit = { current, now, rename, label, before };
  const guard = addressGuard(env, edit);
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

  return failedWrite(db, edit);
}
export { labelProblem } from "./label-problem";
export { workspaceViewerUrl } from "./workspace-viewer-url";

export { workspaceAddress } from "./workspace-address";
