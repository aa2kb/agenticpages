import { z } from "zod";

const text = z.string().nullish();

const customHostname = z.object({
  id: z.string(),
  status: text,
  ssl: z
    .object({
      status: text,
      validation_records: z.array(z.object({ txt_name: text, txt_value: text })).nullish(),
      validation_errors: z.array(z.object({ message: text })).nullish(),
    })
    .nullish(),
  ownership_verification: z.object({ type: text, name: text, value: text }).nullish(),
  verification_errors: z.array(z.string()).nullish(),
});

/** Cloudflare's answer about one custom hostname. */
export const customHostnameAnswer = z.object({
  success: z.boolean().nullish(),
  result: customHostname.nullish(),
  errors: z.array(z.object({ message: text })).nullish(),
});

/** A custom hostname as Cloudflare describes it. */
export type CustomHostname = z.infer<typeof customHostname>;
