import type { FlagSpec } from "../types";

export const settingsFlags: FlagSpec[] = [
  {
    name: "subdomain",
    type: "string",
    value: "<label>",
    description: "Change all page links. After a change, wait 24 hours before changing again.",
  },
  {
    name: "confirm-subdomain",
    type: "string",
    value: "<label>",
    description: "Confirm the new label after reviewing the effects on shared links.",
  },
  {
    name: "header-logo",
    type: "string",
    value: "<file>",
    description: 'PNG, JPEG or WebP, up to 64 KiB. Recommended 320 × 64 px. Use "" to reset.',
  },
  ...["background", "text", "accent"].map((part) => ({
    name: `header-${part}`,
    type: "string" as const,
    value: "<hex>",
    description: `Header ${part} color in #RRGGBB. Use "" to reset.`,
  })),
  { name: "name", type: "string", value: "<text>", description: "New workspace name." },
  {
    name: "allow-join",
    type: "boolean",
    negatable: true,
    description: "Let people with a verified work email join without an invitation.",
  },
  {
    name: "domain-sharing",
    type: "boolean",
    negatable: true,
    description: "Allow sharing pages with everyone at the work domain.",
  },
  {
    name: "client-access",
    type: "boolean",
    negatable: true,
    description: "Allow inviting people outside the workspace, and public or email-gated pages.",
  },
  {
    name: "detailed-analytics",
    type: "boolean",
    negatable: true,
    description:
      "Measure views, clicks, sign-ins and first invitation image loads when page analytics is enabled.",
  },
  {
    name: "analytics",
    type: "boolean",
    negatable: true,
    description: "Count page views in the viewer.",
  },
  { name: "comments", type: "boolean", negatable: true, description: "Allow comments on pages." },
  {
    name: "comment-visibility",
    type: "string",
    value: "<all|own>",
    description: "all: everyone sees every comment. own: readers see their own and the team's.",
  },
  {
    name: "header-name",
    type: "boolean",
    negatable: true,
    description: "Show the page name in the viewer header.",
  },
  {
    name: "header-label",
    type: "string",
    value: "<text>",
    description: 'Company name in the viewer header (34 characters, "" clears).',
  },
  {
    name: "header-notice",
    type: "string",
    value: "<text>",
    description: 'Short notice in the viewer header (32 characters, "" clears).',
  },
];
