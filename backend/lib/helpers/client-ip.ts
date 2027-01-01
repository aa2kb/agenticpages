import type { Context } from "hono";
/** The caller's IP as Cloudflare saw it. */
export const clientIp = (c: Context): string => c.req.header("cf-connecting-ip") ?? "unknown";
