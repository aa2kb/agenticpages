type BannedUser = { readonly clerkId: string; readonly email: string };
type BanEvent = Readonly<Record<string, unknown>> & { readonly id: string; updated_at: number };

/** The data of the message Clerk sends when someone bans this user. */
export function createBanEvent(user: BannedUser): BanEvent {
  return {
    banned: true,
    email_addresses: [{ email_address: user.email, id: "main" }],
    first_name: null,
    id: user.clerkId,
    image_url: null,
    last_name: null,
    locked: false,
    primary_email_address_id: "main",
    updated_at: Date.now(),
  };
}
