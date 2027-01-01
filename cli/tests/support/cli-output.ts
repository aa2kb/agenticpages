import { accessReplies } from "../../src/replies/access";
import { check } from "../../src/replies/check";
import { contentReplies } from "../../src/replies/content";
import { siteReplies } from "../../src/replies/site";
import { teamReplies } from "../../src/replies/team";

const identified = check.object({ id: check.text });
const site = check.object({
  id: check.text,
  url: check.text,
  name: check.text,
  subdomain: check.text,
  viewerUrl: check.text,
  folderId: check.text,
  siteSubdomain: check.optional(check.text),
  workspaceSiteUrl: check.optional(check.nullable(check.text)),
  kind: check.text,
});

/** Validate stdout before using its fields as inputs to another command. */
export const output = {
  record: check.record,
  site: check.object({ site }),
  workspace: teamReplies.workspaceDetail,
  drives: check.object({ drives: check.list(identified) }),
  view: check.object({ frameUrl: check.text }),
  error: check.object({ error: check.object({ status: check.number }) }),
  users: accessReplies.usersList,
  identity: check.object({ user: check.object({ email: check.text }) }),
  device: accessReplies.connectDeviceShow,
  keys: accessReplies.keysList,
  sent: siteReplies.sharesSend,
  version: contentReplies.versionDetail,
  versions: contentReplies.versionsList,
  files: contentReplies.filesList,
  publish: check.object({
    site: check.object({ id: check.text, url: check.text }),
    activated: check.boolean,
    url: check.text,
  }),
  plan: check.object({ paths: check.list(check.object({ path: check.text, status: check.text })) }),
  doctor: check.object({
    ok: check.boolean,
    checks: check.list(check.object({ name: check.text, status: check.text })),
  }),
  timeline: check.object({
    items: check.list(check.object({ type: check.text })),
    nextCursor: check.text,
  }),
} as const;
