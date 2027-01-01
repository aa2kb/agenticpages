/** Test helper: a site row straight in the database (the site routes are another slice). */
import { sites } from "../../db/schema";
import { newId } from "../../lib/helpers/ids";
import type { Harness } from "./helpers";

export async function seedSite(
  h: Harness,
  ownerId: string,
  subdomain = `site${Math.random().toString(36).slice(2, 8)}`,
) {
  const [site] = await h.db
    .insert(sites)
    .values({ id: newId("st"), ownerId, name: subdomain, subdomain })
    .returning();
  return site!;
}
