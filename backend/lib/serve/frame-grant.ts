import { z } from "zod";

const credential = z
  .union([
    z.object({ session: z.string() }),
    z.object({
      readerEpoch: z.number(),
      expires: z.number(),
      challenge: z.string().optional(),
      inviteSession: z.string().optional(),
    }),
    z.object({ apiKey: z.string() }),
  ])
  .nullable();

const grantFields = z.object({
  credential,
  sid: z.string(),
  ep: z.number(),
  parent: z.string(),
  email: z.string().nullable(),
  exp: z.number(),
});

/** The cookie of a page inside the viewer. */
export const frameGrant = grantFields.extend({ t: z.literal("frame") });

/** The hand-off to a page's own host while changes are paused. */
export const pausedHandoff = grantFields.extend({
  t: z.literal("paused-frame"),
  target: z.string(),
  client: z.string(),
});

export type FrameGrant = z.infer<typeof frameGrant>;
export type PausedHandoff = z.infer<typeof pausedHandoff>;
