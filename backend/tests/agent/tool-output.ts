import { z } from "zod";

import { parseJson } from "../../lib/helpers/parse-json";
import { required } from "../support/required";

const text = z.string();
const record = z.record(text, z.unknown());
const identifier = z.looseObject({ id: text });
const tool = z.looseObject({
  name: text,
  description: text,
  inputSchema: z.looseObject({ type: text, properties: record.optional() }),
});
const tools = z.object({ result: z.object({ tools: z.array(tool) }) });
const envelope = z.object({ result: z.object({ content: z.array(z.object({ text })) }) });
const failure = z.looseObject({ error: z.looseObject({ code: text, message: text }) });
const site = z.object({ site: identifier });
const structured = z.object({ result: z.object({ structuredContent: site }) });

/** Check the tool result before parsing the nested JSON text. */
export function toolText(response: { data: unknown }): unknown {
  const { result } = envelope.parse(response.data);
  const parsed = parseJson(required(result.content[0]).text);
  if (parsed === undefined) throw new TypeError("Expected JSON tool output");
  return parsed;
}

/** Shapes exercised by the discovery, publishing and rollback workflows. */
export const toolOutput = {
  tools,
  structured,
  site,
  failure,
  sites: z.object({ sites: z.array(identifier) }),
  versions: z.object({ versions: z.array(z.looseObject({ version: z.number() })) }),
  rollback: z.object({ activeVersion: z.number() }),
  domain: z.object({ domain: record }),
} as const;
