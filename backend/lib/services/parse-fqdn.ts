import { badRequest } from "../helpers/errors";

const MAX_HOST_LENGTH = 253;
const HOST_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

function readHostname(raw: string): string {
  const name = raw.trim();
  if (/\p{Cc}/u.test(raw) || !name || /[\s\\/?#@:*%]/u.test(name) || name.endsWith(".")) {
    throw badRequest("Enter a hostname only", "invalid_domain");
  }
  let hostname: string;
  try {
    hostname = new URL(`https://${name}`).hostname;
  } catch {
    throw badRequest("Invalid hostname", "invalid_domain");
  }
  if (hostname.length > MAX_HOST_LENGTH) {
    throw badRequest("That domain name is too long", "invalid_domain");
  }

  return hostname;
}
/** A valid public host name, lower-cased, or a 400. */
export function parseFqdn(raw: string): { hostname: string; subdomain: string; domain: string } {
  const hostname = readHostname(raw);
  const labels = hostname.split(".");
  const first = labels[0];
  const last = labels.at(-1);
  if (!first || !last || labels.length < 2 || !labels.every((l) => HOST_LABEL.test(l))) {
    throw badRequest("Enter a domain like docs.example.com", "invalid_domain");
  }
  if (/^\d+$/.test(last)) {
    throw badRequest("Use a domain name, not an IP address", "invalid_domain");
  }
  if (last.length < 2) {
    throw badRequest("Enter a domain like docs.example.com", "invalid_domain");
  }
  // example.com has no sub-label: keep the whole name as the parent.
  if (labels.length === 2) return { hostname, subdomain: "@", domain: hostname };
  return { hostname, subdomain: first, domain: labels.slice(1).join(".") };
}
