import type { Pool } from "pg";

import type { event } from "../contracts/visitor-activity";
import { parameters } from "../helpers/db";
import type { z } from "../helpers/openapi";
import type { timelineCursor } from "../helpers/token-claims";
import { countedComment } from "./counted-comment";

type Scope = { sql: string; args: string[] };

type Event = z.infer<typeof event>;

// Prefixes give events a deterministic order even if two actions have the same millisecond.
// Never join on user-supplied URLs. File paths come only from the measured version.

const CODE_WINDOW = 600_000;
function historyQuery(scope: Scope, resume: z.infer<typeof timelineCursor> | null): string {
  // Drive message lookups from the visitor’s few shares. Reuse this set across the three mail stages.
  return `WITH chosen AS (${scope.sql}),
    shares AS MATERIALIZED (SELECT sh.id,sh.site_id,sh.created_at FROM site_shares sh JOIN chosen s ON s.id=sh.site_id WHERE sh.email=?),
    mail AS MATERIALIZED (SELECT m.id,sh.site_id,m.sent_at,CASE WHEN m.opened_at IS NOT NULL THEN greatest(m.sent_at,m.opened_at) END opened_at,m.linked_at,m.device
             FROM shares sh JOIN invite_messages m ON m.share_id=sh.id WHERE m.sent_at IS NOT NULL),
    invitations(id,at,type,"siteId",device) AS MATERIALIZED (
      SELECT '0:'||id,created_at,'invited',site_id,NULL FROM shares
      UNION ALL SELECT '1:'||id,sent_at,'email_sent',site_id,NULL FROM mail
      UNION ALL SELECT '2:'||id,opened_at,'email_open',site_id,NULL FROM mail WHERE opened_at IS NOT NULL
      UNION ALL SELECT '3:'||id,linked_at,'link_open',site_id,device FROM mail WHERE linked_at IS NOT NULL
    ),
    events(id,at,type,"siteId",device,browser,platform,path,target,version,"commentId") AS (
      SELECT id,at,type,"siteId",device,NULL,NULL,NULL,NULL,NULL,NULL FROM invitations
      UNION ALL SELECT '5:'||r.id,r.at,'viewer_open',r.site_id,r.device,r.browser,r.platform,NULL,NULL,r.version,NULL
        FROM chosen s JOIN reader_opens r ON r.site_id=s.id WHERE r.reader=? AND r.at BETWEEN ? AND ?
      UNION ALL SELECT (CASE o.kind WHEN 'auth' THEN '4:' WHEN 'view' THEN '6:' ELSE '7:' END)||o.id,
        CASE WHEN o.kind='auth' THEN o.verified ELSE o.at END,CASE WHEN o.kind='auth' THEN 'sign_in' ELSE o.kind END,
        o.site_id,o.device,o.browser,o.platform,
        (SELECT f.path FROM files f JOIN versions v ON v.id=f.version_id WHERE f.id=o.file_id AND v.site_id=o.site_id AND v.version=o.version),
        o.target,o.version,NULL FROM observations o JOIN chosen s ON s.id=o.site_id
        WHERE o.workspace_id=? AND o.reader=? AND o.at BETWEEN ? AND ?
      UNION ALL SELECT '8:'||c.id,c.created_at,CASE WHEN c.parent_id IS NULL THEN 'comment' ELSE 'reply' END,
        c.site_id,NULL,NULL,NULL,c.path,NULL,NULL,c.id FROM comments c JOIN chosen s ON s.id=c.site_id
        WHERE lower(c.author_email)=? AND ${countedComment("c")} AND c.created_at BETWEEN ? AND ?
    )
    SELECT e.*,s.name "siteName" FROM events e JOIN chosen s ON s.id=e."siteId" WHERE e.at BETWEEN ? AND ?
      ${resume ? "AND (e.at < ? OR (e.at = ? AND e.id < ?))" : ""}
      ORDER BY e.at DESC,e.id DESC LIMIT ?`;
}
/** Read an external visitor’s events in stable reverse chronological order. */

export async function history(
  db: Pool,
  scope: Scope,
  {
    workspace,
    visitor,
    from,
    at,
    limit,
    resume,
  }: {
    workspace: string;
    visitor: string;
    from: number;
    at: number;
    limit: number;
    resume: z.infer<typeof timelineCursor> | null;
  },
): Promise<Event[]> {
  const query = historyQuery(scope, resume);
  const { rows: results } = await db.query<Event>(parameters(query), [
    ...scope.args,
    visitor,
    visitor,
    from,
    at,
    workspace,
    visitor,
    from - CODE_WINDOW,
    at,
    visitor,
    from,
    at,
    from,
    at,
    ...(resume ? [resume.at, resume.at, resume.id] : []),
    limit + 1,
  ]);
  return results;
}
