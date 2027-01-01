import type { FlagSpec } from "../types";

export const GLOBAL_FLAGS: FlagSpec[] = [
  {
    name: "json",
    type: "boolean",
    description: "Print the result as JSON (stable, for scripts and agents).",
  },
  {
    name: "api-url",
    type: "string",
    value: "<url>",
    description: "API address. Default https://agenticpages.dev, or AGENTICPAGES_API_URL.",
  },
  {
    name: "key",
    type: "string",
    value: "<key>",
    description: "API key to use. Default AGENTICPAGES_API_KEY, then the key saved by `login`.",
  },
  {
    name: "quiet",
    type: "boolean",
    alias: "q",
    description:
      "Print only the essential value (an id, a URL, one item per line), or nothing. No status lines.",
  },
  {
    name: "yes",
    type: "boolean",
    alias: "y",
    description:
      "Don't ask for confirmation. Required for destructive commands when stdin is not a terminal.",
  },
  { name: "no-color", type: "boolean", description: "Turn off colors (also NO_COLOR=1)." },
  { name: "help", type: "boolean", alias: "h", description: "Show help." },
  { name: "version", type: "boolean", alias: "v", description: "Show the CLI version." },
];
