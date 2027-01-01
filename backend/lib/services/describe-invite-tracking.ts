type Tracked = { readonly pixel: string | null };

/** Tells the recipient what the workspace records about an invitation, or nothing when it records nothing. */
export function describeInviteTracking(message: Tracked | null): string {
  if (!message) return "";
  return message.pixel
    ? "The workspace records the first load of this email’s image and use of your personal link."
    : "The workspace records use of your personal link.";
}
