import { defineScheduled } from "void";

import { createDb, withDatabase } from "../lib/helpers/db";
import { catchUp } from "../lib/services/clerk-sync";

export const cron = "17 2 * * *";

export default defineScheduled(async (_controller, env) =>
  withDatabase(env, async (bindings) => {
    try {
      await catchUp(createDb(bindings.DB), bindings);
    } catch {
      // Never send a query, profile or provider response to Worker logs.
      throw new Error("Clerk catch-up failed without committing changes");
    }
  }),
);
