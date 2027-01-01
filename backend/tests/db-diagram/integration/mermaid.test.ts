import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import * as schema from "../../../db/schema.ts";
import { tablesOf, toMarkdown, toMermaid } from "../../../scripts/db-diagram/mermaid.ts";

describe("database diagram", () => {
  const tables = tablesOf(schema);

  it("includes every table, key and relation", () => {
    const diagram = toMermaid(tables);
    expect(tables).toHaveLength(34);
    expect(diagram).toContain('site_shares ||--o{ invite_messages : "share_id"');
    expect(diagram).toContain('sites ||--o{ reader_opens : "site_id"');
    expect(diagram).toContain('sites ||--o{ viewer_device_days : "site_id"');
    expect(diagram).toContain('site_shares ||--o{ page_invites : "share_id"');
    expect(diagram).toContain('sites ||--o{ frame_tickets : "site_id"');
    expect(diagram).toContain('sites ||--o{ observations : "site_id"');
    expect(diagram).toContain("    users {");
    expect(diagram).toContain("text id PK");
    expect(diagram).toContain("text clerk_id UK");
    expect(diagram).toContain('sites ||--o{ versions : "site_id"');
    expect(diagram).toContain('versions ||--o{ files : "version_id"');
    expect(diagram).toContain('users ||--o{ api_keys : "user_id"');
  });

  // The doc lives in the private main repo's docs/ folder; the standalone open-source checkout has no copy to compare.
  const docPath = path.resolve(import.meta.dirname, "../../../../../docs/database-schema.md");
  it.skipIf(!existsSync(docPath))(
    "docs/database-schema.md is up to date (run pnpm db:generate)",
    () => {
      const file = readFileSync(docPath, "utf8");
      expect(file).toBe(toMarkdown(tables));
    },
  );
});
