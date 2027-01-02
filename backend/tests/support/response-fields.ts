import { z } from "zod";

import { PageMetaSchema } from "../../lib/helpers/schemas";
import { ThreadSchema } from "../../lib/routes/comments";
import { DomainSchema } from "../../lib/routes/domains";
import { FolderSchema } from "../../lib/routes/pages";
import { SiteSchema, VersionSchema } from "../../lib/services/siteviews";
import { MemberSchema, WorkspaceSchema } from "../../lib/services/workspaces";

const text = z.string();
const number = z.number();
const flag = z.boolean();
const record = z.record(text, z.unknown());
const identified = z.looseObject({ id: text });
const share = z.looseObject({ id: text, email: text, role: text });
const drive = z.looseObject({
  id: text,
  personal: flag,
  primary: flag,
  can: record,
  members: z.array(identified),
});
const pageRow = z.looseObject({ id: text });
const file = z.looseObject({ path: text, hash: text, contentType: text });
const listed = file.extend({ createdAt: text, modifiedAt: text });
const views = z.looseObject({ views: number });
const items = z.array(record);
const daily = z.array(views);
const readers = z.array(record);
const app = z.looseObject({ appId: text, id: text });
const error = z.looseObject({ code: text, message: text, requestId: text });
const visitorEvent = z.looseObject({ type: text });
const timeline = z.looseObject({
  items: z.array(visitorEvent),
  asOf: number,
  nextCursor: text.nullable(),
});
const deviceRows = z.looseObject({ items: z.array(views), source: text });

/** Validate only the field a test requests. Keep additional keys for exact response comparisons. */
export const responseFields = {
  access: text,
  activity: z.array(record),
  activeVersion: number.nullable(),
  apiKey: text,
  app,
  appSecret: text,
  breadcrumb: z.array(z.looseObject({ name: text })),
  clientName: text,
  code: text,
  comments: z.looseObject({ canComment: flag, count: number }),
  connections: z.array(identified),
  daily,
  days: number,
  deviceCode: text,
  domain: DomainSchema,
  domains: z.array(DomainSchema),
  drives: z.array(drive),
  enabled: flag,
  error,
  file,
  files: z.array(file),
  folder: FolderSchema,
  folders: z.array(identified),
  frameUrl: text,
  groups: z.array(z.looseObject({ page: identified, threads: z.array(ThreadSchema) })),
  header: z.looseObject({ enabled: flag }),
  hidden: number,
  install: text,
  items,
  key: identified,
  keys: z.array(identified),
  links: z.array(record),
  me: z.looseObject({ email: text.nullable() }),
  member: identified,
  members: z.array(MemberSchema),
  missing: z.array(z.looseObject({ path: text })),
  name: text,
  nextCursor: text,
  page: PageMetaSchema,
  pages: z.array(pageRow),
  readers,
  registered: z.array(text),
  reserved: z.array(text),
  results: z.array(z.looseObject({ status: text, share: share.nullable() })),
  share,
  shares: z.array(share),
  site: SiteSchema,
  sites: z.array(SiteSchema),
  skipped: z.array(text),
  stats: record,
  status: text,
  thread: ThreadSchema,
  threads: z.array(ThreadSchema),
  total: views,
  totals: views,
  urls: z.array(z.looseObject({ url: text, path: text })),
  user: z.looseObject({ email: text, isAdmin: flag }),
  userCode: text,
  users: z.array(identified),
  version: VersionSchema,
  versions: z.array(VersionSchema),
  viewerUrl: text,
  viewers: z.array(z.looseObject({ email: text })),
  visibility: text,
  visitors: z.array(record),
  weeks: z.array(z.looseObject({ weekStart: text })),
  workspace: WorkspaceSchema,
  workspaces: z.array(WorkspaceSchema),
} as const;

/** Compound responses whose tests inspect multiple related fields. */
export const responseBodies = {
  key: z.looseObject({ apiKey: text, key: identified }),
  app: z.looseObject({ app, appSecret: text }),
  authorization: z.looseObject({ code: text }),
  device: z.looseObject({ userCode: text, deviceCode: text }),
  validation: z.looseObject({
    error: error.extend({ details: z.array(z.looseObject({ path: text, message: text })) }),
  }),
  files: z.looseObject({ files: z.array(listed), version: VersionSchema }),
  directory: z.looseObject({ pages: z.array(pageRow), folders: z.array(identified) }),
  rows: z.looseObject({ pages: z.array(pageRow), page: PageMetaSchema }),
  drives: z.looseObject({ drives: z.array(drive), page: PageMetaSchema }),
  stats: z.looseObject({ readers, daily }),
  profile: z.looseObject({
    pages: z.array(record),
    recentComments: z.array(z.looseObject({ body: text })),
  }),
  traffic: z.looseObject({ items, nextCursor: text.nullable() }),
  timeline,
  devices: deviceRows,
  viewer: z.looseObject({ page: z.looseObject({ id: text, viewerUrl: text }) }),
  cli: z.looseObject({ files: z.array(z.looseObject({ name: text, available: flag })) }),
  rpcError: z.looseObject({ error: z.looseObject({ code: number, message: text }) }),
  rpc: z.looseObject({ result: z.looseObject({ isError: flag }) }),
  protocol: z.looseObject({ result: z.looseObject({ protocolVersion: text }) }),
  batch: z.array(z.looseObject({ id: z.union([number, text]) })),
  text,
  health: z.looseObject({ version: text }),
  reserved: z.looseObject({ reserved: z.array(text) }),
  activity: z.looseObject({
    pages: z.array(z.looseObject({ activity: z.looseObject({ daily: z.array(number) }) })),
  }),
  events: z.looseObject({ items: z.array(visitorEvent) }),
} as const;
