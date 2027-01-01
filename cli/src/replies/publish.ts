import { check } from "./check";

const isVersion = check.object({
  id: check.text,
  version: check.number,
  defaultPage: check.nullable(check.text),
  fileCount: check.number,
  totalSize: check.number,
  active: check.boolean,
});
const isSite = check.object({
  id: check.text,
  name: check.text,
  subdomain: check.text,
  host: check.text,
  url: check.text,
  activeVersion: check.nullable(check.number),
});
/** Fields used by publish commands. Additional fields pass through unchanged. */
export const publishReplies = {
  site: check.object({ site: isSite }),
  versions: check.object({
    versions: check.list(isVersion),
    activeVersion: check.nullable(check.number),
  }),
  files: check.object({ files: check.list(check.object({ path: check.text, hash: check.text })) }),
  version: check.object({ version: isVersion }),
  manifest: check.object({
    registered: check.list(check.text),
    missing: check.list(check.object({ path: check.text, sha256: check.text, size: check.number })),
  }),
  presign: check.object({ urls: check.list(check.object({ path: check.text, url: check.text })) }),
  acknowledgement: check.record,
  result: check.object({ versions: check.list(isVersion) }),
} as const;
