import type { CustomHostname } from "./custom-hostname";
import type { DnsRecord, SaasState } from "./saas-types";

function validationRecords(hostnameRecord: CustomHostname): DnsRecord[] {
  const records: DnsRecord[] = [];
  const own = hostnameRecord.ownership_verification;
  if (own?.name && own.value) records.push({ type: "TXT", name: own.name, value: own.value });
  for (const validation of hostnameRecord.ssl?.validation_records ?? []) {
    if (validation.txt_name && validation.txt_value) {
      records.push({ type: "TXT", name: validation.txt_name, value: validation.txt_value });
    }
  }

  return records;
}
/** Map a validated hostname and its DNS challenges to the provider-independent state. */

export function fromCloudflare(hostnameRecord: CustomHostname): SaasState {
  const records = validationRecords(hostnameRecord);
  const errors = [
    ...(hostnameRecord.verification_errors ?? []),
    ...(hostnameRecord.ssl?.validation_errors ?? []).map((e) => e.message ?? "").filter(Boolean),
  ];
  return {
    id: hostnameRecord.id,
    hostnameStatus: hostnameRecord.status ?? "pending",
    sslStatus: hostnameRecord.ssl?.status ?? "initializing",
    records,
    errors,
  };
}
