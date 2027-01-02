export type PageScope = { sql: string; args: string[] };

/** The active pages the caller may report on, as SQL with its arguments. */
export function workspaceScope(
  workspace: string,
  actor: string,
  { site, kind }: { site?: string | undefined; kind?: string | undefined } = {},
): PageScope {
  return {
    sql: `SELECT id,name,analytics_enabled FROM sites WHERE workspace_id=? AND status='active'
      AND NOT EXISTS (SELECT 1 FROM folders f WHERE f.id=sites.folder_id AND f.personal=1 AND f.owner_id<>?)${
        site ? " AND id=?" : ""
      }${kind ? " AND kind=?" : ""}`,
    args: [workspace, actor, ...(site ? [site] : []), ...(kind ? [kind] : [])],
  };
}
