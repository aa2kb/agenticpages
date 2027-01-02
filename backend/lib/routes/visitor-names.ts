import { and, inArray, isNull } from "drizzle-orm";

import { readers, users } from "../../db/schema";
import type { Db } from "../helpers/db";
import { distinct } from "../helpers/distinct";
import { displayName } from "../services/workspaces";
import type { VisitorTotal } from "./visitor-totals";
/** Resolve reader names and invitation senders in bounded queries. */

export async function visitorNames(
  db: Db,
  acc: Map<string, VisitorTotal>,
): Promise<{ names: Map<string, string | null>; inviters: Map<string, string> }> {
  const emails = [...acc.keys()];
  const names = new Map<string, string | null>();
  for (let i = 0; i < emails.length; i += 90) {
    const batch = emails.slice(i, i + 90);
    const [guests, accounts] = await Promise.all([
      db
        .select({ email: readers.email, name: readers.name })
        .from(readers)
        .where(inArray(readers.email, batch)),
      db
        .select()
        .from(users)
        .where(and(isNull(users.deletedAt), inArray(users.email, batch))),
    ]);
    for (const row of guests) names.set(row.email, row.name);
    for (const account of accounts) {
      names.set(
        account.email.toLowerCase(),
        displayName(account) ?? names.get(account.email.toLowerCase()) ?? null,
      );
    }
  }
  const inviterIds = distinct([...acc.values()].flatMap((a) => a.inviters));
  const inviters = new Map<string, string>();
  for (let i = 0; i < inviterIds.length; i += 90) {
    for (const account of await db
      .select()
      .from(users)
      .where(inArray(users.id, inviterIds.slice(i, i + 90)))) {
      inviters.set(account.id, displayName(account) ?? account.email);
    }
  }

  return { names, inviters };
}
