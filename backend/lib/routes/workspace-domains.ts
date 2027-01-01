import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, ne, sql } from "drizzle-orm";

import { sites, workspaces } from "../../db/schema";
import { setDomain, verifyDomain, removeDomain } from "../contracts/workspace-access";
import { badRequest, conflict } from "../helpers/errors";
import { randomId } from "../helpers/ids";
import { logFailure } from "../helpers/log-failure";
import { requireRow } from "../helpers/require-row";
import { logActivity, requireWsAdmin, workspaceView } from "../services/workspaces";
import type { AppEnv } from "../types";
import { lookupTxt } from "./lookup-txt";
import { PUBLIC_MAIL } from "./workspace-mail";

const DOMAIN_RE = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

async function domainCheck(domain: string, token: string): Promise<string | null> {
  const expected = `agenticpages-verification=${token}`;
  const values = await lookupTxt(`_agenticpages.${domain}`).catch(logFailure("dns.read"));
  if (!values) return "We couldn't check DNS just now. Try again in a minute.";
  if (values.includes(expected)) return null;
  return `No matching TXT record at _agenticpages.${domain} yet. DNS changes can take a few minutes.`;
}

function registerSetDomain(api: OpenAPIHono<AppEnv>): void {
  api.openapi(setDomain, async (c) => {
    const access = await requireWsAdmin(c, c.req.valid("param").ws);
    const { domain } = c.req.valid("json");
    if (!DOMAIN_RE.test(domain)) throw badRequest("Enter a domain like acme.com", "invalid_domain");
    if (PUBLIC_MAIL.has(domain)) {
      throw badRequest(
        `${domain} is a public email provider. Use your company's own domain.`,
        "public_email_domain",
      );
    }
    const db = c.get("db");
    const [taken] = await db
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(and(eq(workspaces.domain, domain), ne(workspaces.id, access.workspace.id)))
      .limit(1);
    const [claimed] = taken
      ? await db
          .select({ v: workspaces.domainVerifiedAt })
          .from(workspaces)
          .where(eq(workspaces.id, taken.id))
          .limit(1)
      : [];
    if (claimed?.v) {
      throw conflict(`${domain} is already verified by another workspace`, "domain_taken");
    }
    const same = access.workspace.domain === domain;
    const [wsResult] = await db
      .update(workspaces)
      .set(same ? {} : { domain, domainToken: randomId(24), domainVerifiedAt: null })
      .where(eq(workspaces.id, access.workspace.id))
      .returning();
    const ws = requireRow(wsResult);
    return c.json(
      {
        workspace: workspaceView(ws, access.role, {
          current: ws.id === c.get("user").currentWorkspaceId,
        }),
      },
      200,
    );
  });
}

function registerVerifyDomain(api: OpenAPIHono<AppEnv>): void {
  api.openapi(verifyDomain, async (c) => {
    const access = await requireWsAdmin(c, c.req.valid("param").ws);
    const ws0 = access.workspace;
    if (!ws0.domain || !ws0.domainToken) throw badRequest("Set a domain first", "no_domain");
    const current = c.get("user").currentWorkspaceId === ws0.id;
    const verifiedMessage = `${ws0.domain} is verified.`;
    const problem = ws0.domainVerifiedAt ? null : await domainCheck(ws0.domain, ws0.domainToken);
    if (ws0.domainVerifiedAt || problem) {
      return c.json(
        {
          workspace: workspaceView(ws0, access.role, { current }),
          verified: Boolean(ws0.domainVerifiedAt),
          message: problem ?? verifiedMessage,
        },
        200,
      );
    }
    const db = c.get("db");
    const [wsResult] = await db
      .update(workspaces)
      .set({ domainVerifiedAt: new Date() })
      .where(eq(workspaces.id, ws0.id))
      .returning();
    const ws = requireRow(wsResult);
    await logActivity(db, ws0.id, {
      actorEmail: c.get("user").email,
      action: "verified the domain",
      targetType: "domain",
      targetId: ws0.id,
      targetName: ws0.domain,
    });
    return c.json(
      {
        workspace: workspaceView(ws, access.role, { current }),
        verified: true,
        message: verifiedMessage,
      },
      200,
    );
  });
}

function registerRemoveDomain(api: OpenAPIHono<AppEnv>): void {
  api.openapi(removeDomain, async (c) => {
    const access = await requireWsAdmin(c, c.req.valid("param").ws);
    const db = c.get("db");
    const [wsResult] = await db
      .update(workspaces)
      .set({ domain: null, domainToken: null, domainVerifiedAt: null, allowJoin: false })
      .where(eq(workspaces.id, access.workspace.id))
      .returning();
    const ws = requireRow(wsResult);
    await db
      .update(sites)
      .set({ viewerEpoch: sql`${sites.viewerEpoch} + 1` })
      .where(eq(sites.workspaceId, ws.id));
    return c.json(
      {
        workspace: workspaceView(ws, access.role, {
          current: ws.id === c.get("user").currentWorkspaceId,
        }),
      },
      200,
    );
  });
}

/** Set, verify and remove a workspace email domain. */
export function registerWorkspaceDomains(api: OpenAPIHono<AppEnv>): void {
  registerSetDomain(api);
  registerVerifyDomain(api);
  registerRemoveDomain(api);
}
