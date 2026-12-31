import { maintenance } from "./read-only";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../db/schema";

export function createDb(d1: D1Database) {
  return drizzle(d1, { schema });
}

export type Db = ReturnType<typeof createDb>;

// Only application-generated statements reach this binding. Fail closed on a new mutation on a GET path.
export function readDatabase(db: D1Database): D1Database {
  return new Proxy(db, {
    get(target, key) {
      if (key === "prepare") return (text: string) => {
        if (!/^\s*(select|with)\b/i.test(text) || /\b(insert|update|delete|replace|returning)\b|;\s*\S/i.test(text)) throw maintenance();
        return target.prepare(text);
      };
      if (key === "batch") return target.batch.bind(target);
      throw maintenance();
    },
  });
}
