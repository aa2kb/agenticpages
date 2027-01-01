/**
 * A site's extra addresses. Teams manage their own pages, so a request is live at once: there is no approval step.
 * - organization: a name under the platform domain (`docs.agenticpages.dev`). Active as soon as it is added.
 * - custom: the customer's own domain (`docs.example.com`). Needs a certificate from Cloudflare for SaaS, so it walks
 *   pending_dns -> pending_cert -> active, and goes live once the user has made the DNS change.
 * New rows are saved as `approved`. Rows left `pending_approval` (or `rejected`) by the old approval step are never
 * served or checked; their owner can remove them.
 */

export const MAX_DOMAINS_PER_SITE = 1;

export { addDomain } from "./add-domain";
export { availableDomains } from "./available-domains";
export { hasVerifiedCertificate } from "./domain-certificate";
export { type DomainContext } from "./domain-context";
export { domainView } from "./domain-view";
export { listSiteDomains } from "./list-site-domains";
export { parseFqdn } from "./parse-fqdn";
export { processPendingCerts, type CertRun } from "./pending-certs";
export { removeDomain } from "./remove-domain";
export { resolveRequest, type DomainInput } from "./resolve-request";
export { verifySiteDomains } from "./verify-site-domains";
