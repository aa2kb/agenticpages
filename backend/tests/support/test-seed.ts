import type { Site } from "../../db/schema";
/** Test helper: a site row straight in the database (the site routes are another slice). */
import { sites } from "../../db/schema";
import { newId } from "../../lib/helpers/ids";
import type { Harness } from "./harness";
import { required } from "./required";

export async function seedSite(
  harness: Harness,
  ownerId: string,
  subdomain = `site${Math.random().toString(36).slice(2, 8)}`,
): Promise<Site> {
  const [site] = await harness.db
    .insert(sites)
    .values({ id: newId("st"), ownerId, name: subdomain, subdomain })
    .returning();
  return required(site);
}
