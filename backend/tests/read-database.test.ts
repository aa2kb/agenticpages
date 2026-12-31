import { expect, it } from "vitest";
import { readDatabase } from "../lib/helpers/db";
import { makeHarness } from "./support/helpers";

it("executes authenticated reads behind the D1 guard and refuses incidental mutation SQL", async () => {
  const h = makeHarness();
  const { key } = await h.user();
  h.env.AP_READ_ONLY = "1";
  h.env.DB = readDatabase(h.env.DB);
  for (const path of ["/api/me","/api/sites","/api/workspaces","/api/workspaces/current/activity","/api/health"]) {
    expect((await h.call("GET", path, { key })).status, path).toBe(200);
  }
  for (const sql of ["insert into users default values", "WITH u AS (select 1) DELETE FROM users", "select 1; UPDATE users SET deleted=1"]) {
    expect(() => h.env.DB.prepare(sql)).toThrow("read-only");
  }
});
