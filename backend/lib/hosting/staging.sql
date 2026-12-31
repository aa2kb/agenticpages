-- Isolated staging only. Apply after the application's PostgreSQL migrations.
CREATE TABLE IF NOT EXISTS publish_locks(site_id TEXT PRIMARY KEY,owner TEXT NOT NULL,started BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS published_sites(site_id TEXT PRIMARY KEY REFERENCES sites(id),workspace_id TEXT NOT NULL REFERENCES workspaces(id),drive_id TEXT NOT NULL REFERENCES folders(id),platform_host TEXT UNIQUE NOT NULL,mode TEXT NOT NULL DEFAULT 'static' CHECK(mode IN ('static','spa')));
CREATE TABLE IF NOT EXISTS publish_audit(site_id TEXT NOT NULL,publisher TEXT NOT NULL,at BIGINT NOT NULL,inventory TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS retired_hosts(host TEXT PRIMARY KEY,site_id TEXT NOT NULL,domain_id TEXT NOT NULL,retired_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS hostname_proofs(domain_id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL,hostname TEXT NOT NULL,verified_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS route_sync(host TEXT PRIMARY KEY,revision INTEGER NOT NULL DEFAULT 1,pending INTEGER NOT NULL DEFAULT 1,owner TEXT,attempts INTEGER NOT NULL DEFAULT 0,retry_at BIGINT NOT NULL DEFAULT 0);

CREATE VIEW route_names AS
 SELECT site_id, platform_host AS host FROM published_sites
 UNION ALL SELECT d.site_id,d.hostname FROM domains d JOIN published_sites p ON p.site_id=d.site_id WHERE d.type='custom';
CREATE VIEW eligible_routes AS
 SELECT n.host,p.workspace_id AS workspaceId,p.drive_id AS driveId,p.site_id AS siteId,p.mode,'active' AS status,'public' AS visibility
 FROM route_names n JOIN published_sites p ON n.site_id=p.site_id
 JOIN sites s ON s.id=p.site_id AND s.workspace_id=p.workspace_id AND s.folder_id=p.drive_id
 JOIN workspaces w ON w.id=p.workspace_id AND w.client_access=1
 JOIN folders f ON f.id=p.drive_id AND f.workspace_id=w.id AND f.kind='drive'
 WHERE s.status='active' AND s.access_level='public' AND s.archived_at IS NULL
 AND NOT EXISTS (SELECT 1 FROM retired_hosts WHERE host=n.host)
 AND s.sandbox=0 AND s.head_enabled=0 AND s.body_enabled=0
 AND (n.host=p.platform_host AND substr(n.host,1,length(s.subdomain)+1)=s.subdomain||'.'
 OR EXISTS(SELECT 1 FROM domains d JOIN hostname_proofs h ON h.domain_id=d.id AND h.workspace_id=w.id AND h.hostname=d.hostname
 WHERE d.site_id=s.id AND d.hostname=n.host AND d.type='custom' AND d.approval_status='approved'
 AND d.dns_status='active' AND d.ssl_status='active' AND d.deleted_by_user=0 AND d.cf_hostname_id IS NOT NULL));

-- Queue invalidations atomically with the corresponding data changes.
CREATE FUNCTION queue_host(target text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO route_sync(host) VALUES(target)
  ON CONFLICT(host) DO UPDATE SET revision=route_sync.revision+1,pending=1
$$;

CREATE FUNCTION invalidate_routes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'published_sites' THEN
    IF TG_OP = 'UPDATE' THEN PERFORM queue_host(OLD.platform_host); END IF;
    PERFORM queue_host(host) FROM route_names WHERE site_id=coalesce(NEW.site_id,OLD.site_id);
  ELSIF TG_TABLE_NAME = 'sites' THEN
    PERFORM queue_host(host) FROM route_names WHERE site_id=NEW.id;
  ELSIF TG_TABLE_NAME = 'workspaces' THEN
    PERFORM queue_host(host) FROM route_names JOIN published_sites USING(site_id) WHERE workspace_id=NEW.id;
  ELSIF TG_TABLE_NAME = 'retired_hosts' THEN
    PERFORM queue_host(NEW.host);
  ELSE
    IF TG_OP <> 'INSERT' THEN PERFORM queue_host(OLD.hostname); END IF;
    IF TG_OP <> 'DELETE' THEN PERFORM queue_host(NEW.hostname); END IF;
  END IF;
  RETURN coalesce(NEW,OLD);
END $$;

CREATE TRIGGER published_change AFTER INSERT OR UPDATE ON published_sites FOR EACH ROW EXECUTE FUNCTION invalidate_routes();
CREATE TRIGGER published_delete BEFORE DELETE ON published_sites FOR EACH ROW EXECUTE FUNCTION invalidate_routes();
CREATE TRIGGER site_changes AFTER UPDATE OF status,access_level,archived_at,folder_id,workspace_id,subdomain,sandbox,head_enabled,body_enabled
  ON sites FOR EACH ROW EXECUTE FUNCTION invalidate_routes();
CREATE TRIGGER workspace_changes AFTER UPDATE OF client_access ON workspaces FOR EACH ROW EXECUTE FUNCTION invalidate_routes();
CREATE TRIGGER retired_insert AFTER INSERT ON retired_hosts FOR EACH ROW EXECUTE FUNCTION invalidate_routes();
CREATE TRIGGER proof_changes AFTER INSERT OR DELETE ON hostname_proofs FOR EACH ROW EXECUTE FUNCTION invalidate_routes();
CREATE TRIGGER domain_changes AFTER UPDATE OR DELETE ON domains FOR EACH ROW WHEN (OLD.type='custom') EXECUTE FUNCTION invalidate_routes();
