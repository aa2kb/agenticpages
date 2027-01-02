import { z } from "zod";

/** When a token stops working, in milliseconds. */
const expiring = z.object({ exp: z.number() });

const viewerFields = expiring.extend({
  inviteSession: z.string().optional(),
  challenge: z.string().optional(),
  sid: z.string(),
  em: z.string(),
  ep: z.number(),
});

/** The two-minute hand-off from the app to a page's own host. */
export const enterClaims = viewerFields.extend({ t: z.literal("enter") });

/** The viewer cookie on a page's own host. */
export const viewerClaims = viewerFields.extend({ t: z.literal("viewer") });

/** The proof that a page's host may embed the viewer. */
export const viewerShellClaims = expiring.extend({
  t: z.literal("viewer-shell"),
  sid: z.string(),
  host: z.string(),
  ep: z.number(),
});

/** The link that lets a document preview read one file, until the page's viewer sessions end. */
export const fileClaims = expiring.extend({
  t: z.literal("file"),
  sid: z.string(),
  ep: z.number(),
  v: z.number(),
  p: z.string(),
});

/** The link that accepts one file of one version. */
export const uploadClaims = expiring.extend({ s: z.string(), v: z.number(), p: z.string() });

/** The reader cookie in the app. */
export const readerClaims = expiring.extend({
  challenge: z.string().optional(),
  t: z.literal("reader"),
  em: z.string(),
  ep: z.number(),
});

/** Where the next page of a ranked report starts. */
export const rankCursor = expiring.extend({
  t: z.string(),
  scope: z.string(),
  at: z.number(),
  rank: z.number(),
  key: z.string(),
});

/** Where the next page of a visitor's timeline starts. */
export const timelineCursor = expiring.extend({
  t: z.string(),
  scope: z.string(),
  asOf: z.number(),
  at: z.number(),
  id: z.string(),
});

export type ViewerClaims = z.infer<typeof viewerClaims>;
export type ViewerShellClaims = z.infer<typeof viewerShellClaims>;
export type UploadClaims = z.infer<typeof uploadClaims>;
export type ReaderClaims = z.infer<typeof readerClaims>;
