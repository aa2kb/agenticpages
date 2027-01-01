import { expect, it } from "vitest";

import { createApi } from "../../../lib/app";
import { transaction, withDatabase } from "../../../lib/helpers/db";
import { createTestPool } from "../../support/postgres";
import { makeWorkerEnv } from "../../support/worker-env";

it("uses a request-local Hyperdrive connection for health and closes it", async () => {
  const api = createApi();
  const pool = await withDatabase(
    makeWorkerEnv({ BASE_DOMAIN: "example.test", APP_URL: "https://app.example.test" }),
    async (bindings) => {
      const result = await api.request(
        "/api/health",
        {},
        { ...bindings, PUBLIC_URL: "https://example.test" },
      );
      expect(result.status).toBe(200);
      expect(await result.json()).toMatchObject({ status: "ok", database: true });
      return bindings.DB;
    },
  );
  expect(pool.ended).toBe(true);
});

it("rolls back a failed batch and preserves bigint milliseconds", async () => {
  const pool = createTestPool();
  await expect(
    transaction(pool, async (client) => {
      await client.query(
        "INSERT INTO rate_limits(key, count, reset_at) VALUES ('k',1,1800000000000)",
      );
      await client.query(
        "INSERT INTO rate_limits(key, count, reset_at) VALUES ('k',2,1800000000001)",
      );
    }),
  ).rejects.toMatchObject({ code: "23505" });
  expect((await pool.query("SELECT * FROM rate_limits")).rows).toHaveLength(0);
  await pool.query("INSERT INTO rate_limits(key,count,reset_at) VALUES ('k',1,1800000000002)");
  expect(
    (await pool.query<{ reset_at: number }>("SELECT reset_at FROM rate_limits")).rows[0]?.reset_at,
  ).toBe(1_800_000_000_002);
});

it("guards personal drives and still allows a workspace cascade", async () => {
  const pool = createTestPool();
  await pool.query(`
    INSERT INTO users(id, clerk_id, email, created_at, updated_at) VALUES ('a','c','a@example.test',1,1);
    INSERT INTO workspaces(id,name,owner_id,created_at,updated_at) VALUES ('w','Team','a',1,1);
    INSERT INTO workspace_members(id,workspace_id,user_id,email,role,status,created_at)
      VALUES('m','w','a','a@example.test','owner','active',1);
    UPDATE workspace_members SET status='active' WHERE id='m';
  `);
  expect((await pool.query("SELECT name FROM folders")).rows).toEqual([{ name: "Personal Drive" }]);
  for (const sql of ["UPDATE folders SET name='x'", "DELETE FROM folders"]) {
    await expect(pool.query(sql)).rejects.toThrow(/fixed/);
  }
  await expect(
    pool.query(
      "INSERT INTO folder_members(id,folder_id,user_id,created_at) SELECT 'bad',id,'a',2 FROM folders",
    ),
  ).rejects.toThrow(/cannot be shared/);
  await pool.query("DELETE FROM workspaces WHERE id='w'");
  expect((await pool.query("SELECT id FROM folders")).rows).toHaveLength(0);
});
