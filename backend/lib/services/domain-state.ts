import type { DomainProblems } from "./domain-problems";
import type { SaasState } from "./saas";

/** Store DNS records and provider errors with each verification result. */

export const metaFromState = (state: SaasState): string =>
  JSON.stringify({ errors: state.errors, records: state.records } satisfies DomainProblems);
