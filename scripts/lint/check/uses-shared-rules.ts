const sharedRules = /(?:^|\/)lint\/rules\.jsonc$/u;

/** Tells whether the "extends" of a lint config names the shared rules and nothing else. */
export function usesSharedRules(parents: unknown): boolean {
  return Array.isArray(parents) && parents.length === 1 && sharedRules.test(String(parents[0]));
}
