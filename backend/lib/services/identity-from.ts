import { z } from "@hono/zod-openapi";

import { unavailable } from "./identity-unavailable";
import type { Identity } from "./users";

const profileSchema = z.object({
  id: z.string().min(1),
  updated_at: z.number().int().positive(),
  primary_email_address_id: z.string().min(1),
  email_addresses: z.array(z.object({ id: z.string(), email_address: z.string().min(1) })),
  first_name: z.string().nullable(),
  last_name: z.string().nullable(),
  image_url: z.string().nullable(),
  banned: z.boolean(),
  locked: z.boolean(),
});

/** Validate a Clerk profile and select its primary address. */
export function identityFrom(data: unknown): Identity {
  const parsed = profileSchema.safeParse(data);
  if (!parsed.success) throw unavailable();
  const profile = parsed.data;
  const email = profile.email_addresses.find(
    (e) => e.id === profile.primary_email_address_id,
  )?.email_address;
  if (!email || !Number.isFinite(new Date(profile.updated_at).getTime())) throw unavailable();
  return {
    clerkId: profile.id,
    email,
    firstName: profile.first_name,
    lastName: profile.last_name,
    imageUrl: profile.image_url,
    banned: profile.banned,
    locked: profile.locked,
    updatedAt: new Date(profile.updated_at),
  };
}
