import { z } from "zod";

import { isRecord } from "../helpers/is-record";
import { parseJson } from "../helpers/parse-json";

const dnsRecord = z.object({
  type: z.enum(["CNAME", "TXT"]),
  name: z.string(),
  value: z.string(),
});

const errorList = z.array(z.string());
const recordList = z.array(dnsRecord);

/** What stops a domain, and the DNS records that its owner has to add. */
export type DomainProblems = {
  readonly errors: string[];
  readonly records: z.infer<typeof recordList>;
};

/** Reads `domains.verification_errors`: a small JSON document, or the plain text of an older row. */
export function readDomainProblems(raw: string | null): DomainProblems {
  if (raw === null || raw === "") return { errors: [], records: [] };
  const stored = parseJson(raw);
  if (stored === undefined || stored === null) return { errors: [raw], records: [] };
  const problems = isRecord(stored) ? stored : {};
  return {
    errors: errorList.safeParse(problems.errors).data ?? [],
    records: recordList.safeParse(problems.records).data ?? [],
  };
}
