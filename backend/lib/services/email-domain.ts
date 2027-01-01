/** Extract the domain used to match workspace accounts. */
export const emailDomain = (email: string | null | undefined): string | null =>
  email ? (email.toLowerCase().split("@")[1] ?? null) : null;
