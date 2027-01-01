type Person = { email: string; name: string | null };
/** Use the email address for people without a display name. */
export const who = (person: Person): string => person.name ?? person.email;
