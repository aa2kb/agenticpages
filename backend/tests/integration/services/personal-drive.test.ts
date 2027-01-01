import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { SQLOutputValue } from "node:sqlite";
import { DatabaseSync } from "node:sqlite";

import { expect, it } from "vitest";

function seedDrives(db: DatabaseSync): void {
  db.exec(`
      INSERT INTO users(id,clerk_id,email,created_at,updated_at) VALUES
        ('a','ca','a@example.com',1,1),('b','cb','b@example.com',1,1);
      INSERT INTO workspaces(id,name,owner_id,personal,created_at,updated_at) VALUES
        ('solo','Personal','a',1,1,1), ('team','Team','a',0,1,1), ('used','Personal','b',1,1,1);
      INSERT INTO workspace_members(id,workspace_id,user_id,email,role,status,created_at) VALUES
        ('1','solo','a','a@example.com','owner','active',1),
        ('2','team','a','a@example.com','owner','active',1),
        ('3','team','b','b@example.com','member','active',1),
        ('4','team',NULL,'pending@example.com','member','invited',1),
        ('5','used','b','b@example.com','owner','active',1);
      INSERT INTO folders(id,workspace_id,parent_id,owner_id,name,kind,created_at,updated_at) VALUES
        ('dr_solo','solo',NULL,'a','Renamed','drive',1,1),
        ('fd_child','solo','dr_solo','a','Drafts','folder',1,1),
        ('dr_team','team',NULL,'a','Team Library','drive',1,1),
        ('dr_used','used',NULL,'b','Main drive','drive',1,1);
      INSERT INTO sites(id,workspace_id,owner_id,folder_id,name,subdomain,created_at,updated_at)
        VALUES ('page','solo','a','dr_solo','Test','stable',1,1);
      INSERT INTO folder_members(id,folder_id,user_id,created_at) VALUES ('grant','dr_used','a',1);
    `);
}
it("repairs renamed solo defaults in place and preserves shared defaults and their grants", () => {
  const db = new DatabaseSync(":memory:");
  const dir = join(import.meta.dirname, "../../../db/migrations");
  const upgrade = "20261230011706_flat_karma.sql";
  const runMigration = (name: string): void => db.exec(readFileSync(join(dir, name), "utf8"));
  try {
    db.exec("PRAGMA foreign_keys = ON");
    const files = readdirSync(dir);
    files.sort();
    for (const file of files) {
      if (file.endsWith(".sql") && file < upgrade) runMigration(file);
    }
    seedDrives(db);
    runMigration(upgrade);
    const rows = (sql: string): Record<string, SQLOutputValue>[] => db.prepare(sql).all();
    expect(rows("SELECT id,name FROM folders WHERE personal=1 AND kind='drive'")).toHaveLength(4);
    expect(
      rows("SELECT id,name FROM folders WHERE personal=1 AND workspace_id='solo' ORDER BY id"),
    ).toEqual([
      { id: "dr_solo", name: "Personal Drive" },
      { id: "fd_child", name: "Drafts" },
    ]);
    expect(rows("SELECT id,name FROM folders WHERE personal=0 ORDER BY id")).toEqual([
      { id: "dr_team", name: "Team Library" },
      { id: "dr_used", name: "Main drive" },
    ]);
    expect(rows("SELECT folder_id FROM folder_members")).toEqual([{ folder_id: "dr_used" }]);
    expect(rows("SELECT folder_id,subdomain FROM sites")).toEqual([
      { folder_id: "dr_solo", subdomain: "stable" },
    ]);
    expect(
      JSON.stringify(
        rows(
          "EXPLAIN QUERY PLAN SELECT id FROM folders WHERE workspace_id='solo' AND owner_id='a' AND personal=1 AND kind='drive'",
        ),
      ),
    ).toContain("folders_personal_idx");
    expect(() => db.exec("UPDATE folders SET name='New' WHERE id='dr_solo'")).toThrow(/fixed/);
    expect(() => db.exec("DELETE FROM folders WHERE id='dr_solo'")).toThrow(/fixed/);
    expect(() =>
      db.exec(
        "INSERT INTO folder_members(id,folder_id,user_id,created_at) VALUES ('bad','fd_child','b',2)",
      ),
    ).toThrow(/cannot be shared/);
    db.exec("DELETE FROM workspaces WHERE id='team'");
    expect(rows("SELECT id FROM folders WHERE workspace_id='team'")).toHaveLength(0);
  } finally {
    db.close();
  }
});
