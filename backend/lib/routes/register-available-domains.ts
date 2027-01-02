import type { OpenAPIHono } from "@hono/zod-openapi";

import { defineOp, jsonResponse, z } from "../helpers/openapi";
import { availableDomains } from "../services/domains";
import type { AppEnv } from "../types";

const domainList = z.object({ domains: z.array(z.string()) }).openapi("AvailableDomains");

/** The public domain lookup, documented with the other domain operations. */
export const availableOp = defineOp({
  method: "get",
  path: "/api/sites/available-domains",
  operationId: "listAvailableDomains",
  summary: "Domains a site name can live under",
  description: "The platform domains of this server. Anyone can read them.",
  tags: ["Domains"],
  access: "public",
  cli: "domains available",
  responses: {
    200: jsonResponse(domainList),
  },
});

const OK = 200;

/** Match the fixed domain lookup before the site ID route. Keep its catalog position in registerDomains. */
export function registerAvailableDomains(api: OpenAPIHono<AppEnv>): void {
  api.openapi({ ...availableOp, hide: true }, (context) =>
    context.json({ domains: availableDomains(context.env) }, OK),
  );
}
