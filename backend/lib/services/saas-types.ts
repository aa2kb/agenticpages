export type DnsRecord = { type: "CNAME" | "TXT"; name: string; value: string };

/** What Cloudflare (or the simulator) says about one custom hostname. */
export type SaasState = {
  id: string;
  /** Cloudflare's hostname status: pending, active, moved, deleted, blocked ... */
  hostnameStatus: string;
  /** Certificate status: initializing, pending_validation, pending_issuance, active ... */
  sslStatus: string;
  /** Extra records the customer must add (ownership TXT, certificate TXT). The CNAME is added by the caller. */
  records: DnsRecord[];
  errors: string[];
};

export type DomainDnsStatus = "pending_dns" | "pending_cert" | "active" | "failed";

export type SaasClient = {
  create: (hostname: string) => SaasState | Promise<SaasState>;
  /** `previous` is the certificate status stored last time; the simulator uses it to take its next step. */
  get: (id: string, previous?: string | null) => SaasState | Promise<SaasState>;
  remove: (id: string) => void | Promise<void>;
};

export type Fetch = typeof fetch;
