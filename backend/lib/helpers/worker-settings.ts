import { z } from "zod";

/** The settings that every request needs (`vars` in void.config.ts). Void does not know their types, so they are checked. */
export const workerSettings = z.object({
  APP_URL: z.string(),
  BASE_DOMAIN: z.string(),
  EMAIL_FROM: z.string(),
  PUBLIC_URL: z.string(),
  SAAS_CNAME_TARGET: z.string(),
});

/** The names of those settings. */
export type WorkerSetting = keyof z.infer<typeof workerSettings>;
