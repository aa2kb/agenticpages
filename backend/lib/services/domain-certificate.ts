import type { Domain } from "../../db/schema";
import { readDomainProblems } from "./domain-problems";

/** Apply the same certificate and verification checks when linking and serving. */
export function hasVerifiedCertificate(
  domain: Pick<Domain, "sslStatus" | "verificationErrors">,
): boolean {
  return (
    domain.sslStatus === "active" &&
    readDomainProblems(domain.verificationErrors).errors.length === 0
  );
}
