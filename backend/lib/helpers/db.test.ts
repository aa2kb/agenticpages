import { describe, expect, it } from "vitest";

import { createTestPool } from "../../tests/support/postgres";
import { withDatabase } from "./db";

const readOnlyEnv = (): unknown => ({
  AP_READ_ONLY: "1",
  HYPERDRIVE: { connectionString: createTestPool().options.connectionString },
});

describe("withDatabase during read-only mode", () => {
  it("gives the rows of a query", async () => {
    const result = await withDatabase(readOnlyEnv(), async ({ DB }) =>
      DB.query("SELECT $1::int AS n", [1]),
    );
    expect(result).toMatchObject({ rows: [{ n: 1 }] });
  });

  it("refuses a write", async () => {
    const write = withDatabase(readOnlyEnv(), async ({ DB }) =>
      DB.query("CREATE TABLE refused (id int)"),
    );
    await expect(write).rejects.toMatchObject({ code: "25006" });
  });
});
