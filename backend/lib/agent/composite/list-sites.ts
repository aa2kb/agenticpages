import type { Tool } from "../tool-types";

/** Lists the caller's sites. */
export const listSites: Tool = {
  name: "list_sites",
  description: "List your sites with their address, URL, who can view them and the live version.",
  inputSchema: {
    type: "object",
    properties: {
      page: { type: "integer", minimum: 1 },
      limit: { type: "integer", minimum: 1, maximum: 100 },
    },
  },
  annotations: { title: "List sites", readOnlyHint: true },
  run: async ({ limit, page }, call) =>
    call({
      method: "GET",
      path: "/api/sites",
      query: { ...(page !== undefined && { page }), ...(limit !== undefined && { limit }) },
    }),
};
