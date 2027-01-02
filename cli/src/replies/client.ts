import { check } from "./check";
/** Fields used by client commands. Additional fields pass through unchanged. */
export const clientReplies = {
  findPages: check.object({
    pages: check.list(
      check.object({
        id: check.text,
        name: check.text,
        subdomain: check.text,
        url: check.text,
        viewerUrl: check.text,
      }),
    ),
    page: check.object({ pages: check.number }),
  }),
  findSites: check.object({
    sites: check.list(
      check.object({
        id: check.text,
        name: check.text,
        subdomain: check.text,
        host: check.text,
        url: check.text,
      }),
    ),
    page: check.object({ pages: check.number }),
  }),
} as const;
