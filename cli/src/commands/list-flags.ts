import type { FlagSpec } from "../types";

/** Search, order and paging of the folder list and the page rows. */
export const listFlags: readonly FlagSpec[] = [
  {
    name: "search",
    type: "string",
    value: "<text>",
    description: "Only names with this text, within the chosen view.",
  },
  {
    name: "sort",
    type: "string",
    value: "<recent|name>",
    description: "Order. Default recent.",
  },
  { name: "page", type: "number", value: "<n>", description: "Page number, starting at 1." },
  {
    name: "limit",
    type: "number",
    value: "<n>",
    description: "Rows per page, 1 to 100. Default 25.",
  },
];
