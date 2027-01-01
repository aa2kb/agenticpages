import { describe, expect, it } from "vitest";

import { makeWorkerEnv } from "../../tests/support/worker-env";
import { withDatabase } from "./db";
import type { WorkerEnv } from "./db";

const readOnlyEnv = (): WorkerEnv => makeWorkerEnv({ AP_READ_ONLY: "1" });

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
