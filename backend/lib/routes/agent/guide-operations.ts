import { defineOp } from "../../helpers/openapi";
import { textResponse } from "./text-response";

const SKILL_TAG = "Agents";

/** `GET /llms.txt` */
export const llmsTxt = defineOp({
  method: "get",
  path: "/llms.txt",
  operationId: "getLlmsTxt",
  summary: "Short guide for AI agents (llms.txt)",
  description:
    "Plain text in the llmstxt.org format: what AgenticPages is, how to get a key, the shortest way to publish, and links.",
  tags: [SKILL_TAG],
  access: "public",
  noCli: "A static text page for agents. The same guidance is in `agenticpages skill`.",
  responses: { 200: textResponse("llms.txt", "text/plain") },
});

/** `GET /llms-full.txt` */
export const llmsFull = defineOp({
  method: "get",
  path: "/llms-full.txt",
  operationId: "getLlmsFullTxt",
  summary: "Full guide for AI agents (llms-full.txt)",
  description:
    "The whole API as plain text: every operation with its CLI command, parameters and body fields. Generated from the OpenAPI document.",
  tags: [SKILL_TAG],
  access: "public",
  noCli:
    "A static text page for agents. The CLI shows the same operations with `agenticpages --help`.",
  responses: { 200: textResponse("llms-full.txt", "text/plain") },
});

const SKILL = {
  method: "get" as const,
  summary: "Agent skill for AgenticPages",
  description:
    "A skill file (Markdown with frontmatter) that teaches an AI agent to publish and manage sites. Save it as `SKILL.md` in a skills folder.",
  tags: [SKILL_TAG],
  access: "public" as const,
  noCli: "`agenticpages skill` prints the same text.",
  responses: { 200: textResponse("The skill file", "text/markdown") },
};

/** `GET /skill.md` */
export const skillMd = defineOp({ path: "/skill.md", operationId: "getSkill", ...SKILL });
/** `GET /.well-known/skill.md` */
export const wellKnownSkill = defineOp({
  path: "/.well-known/skill.md",
  operationId: "getWellKnownSkill",
  ...SKILL,
});
