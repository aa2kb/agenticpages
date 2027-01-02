import { toText } from "../../helpers/to-text";
import type { Tool } from "../tool-types";

/** Opens a page for its caller. It never counts a view, like `agenticpages pages open`. */
export const viewPage: Tool = {
  name: "view_page",
  description:
    "Check your access to a page and get its viewer link, your role, the live version and the number of open comments. " +
    "Works for every page that you can open, also one that someone in another workspace shared with you. " +
    "`access` is allow, sign_in or forbidden. An agent is not a reader, so this never counts a view. CLI: agenticpages pages open",
  inputSchema: {
    type: "object",
    properties: {
      label: {
        type: "string",
        description:
          "The address label of the page, for example `q3-review` (`subdomain` in lists).",
      },
      path: { type: "string", description: "A path inside the page, for example `/pricing`." },
    },
    required: ["label"],
    additionalProperties: false,
  },
  annotations: { title: "Open a page", readOnlyHint: true, openWorldHint: false },
  run: async ({ label, path }, call) =>
    call({
      method: "GET",
      path: `/api/view/${encodeURIComponent(toText(label))}`,
      query: { path, track: "false" },
    }),
};
