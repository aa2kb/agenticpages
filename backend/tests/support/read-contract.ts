import { z } from "zod";

import { required } from "./required";

const text = z.string();
const properties = z.record(text, z.unknown());
const schema = z.looseObject({
  $ref: text.optional(),
  type: z.union([text, z.array(text)]).optional(),
  format: text.optional(),
  maximum: z.number().optional(),
  maxLength: z.number().optional(),
  maxItems: z.number().optional(),
  enum: z.array(z.unknown()).optional(),
  const: z.unknown().optional(),
  properties: properties.optional(),
  items: z.unknown().optional(),
  anyOf: z.array(z.unknown()).optional(),
  oneOf: z.array(z.unknown()).optional(),
  allOf: z.array(z.unknown()).optional(),
});
const content = z.record(text, z.looseObject({ schema, example: z.unknown().optional() }));
const parameter = z.looseObject({ name: text, in: text, schema });
const response = z.looseObject({ content: content.optional(), headers: properties.optional() });
const operation = z.looseObject({
  operationId: text,
  summary: text,
  description: text,
  tags: z.array(text),
  security: z.array(properties),
  "x-codeSamples": z.array(z.looseObject({ lang: text, source: text })),
  "x-cli": text.optional(),
  parameters: z.array(parameter).optional(),
  requestBody: z.looseObject({ content }).optional(),
  responses: z.record(text, response),
});
const contract = z.looseObject({
  openapi: text,
  info: properties,
  servers: z.array(properties),
  paths: z.record(text, z.record(text, operation)),
  components: z.looseObject({ schemas: z.record(text, schema), securitySchemes: properties }),
});
/** OpenAPI test contract with the original extension fields retained. */
export type Doc = z.output<typeof contract>;

/** Check document structure and resolve referenced request schemas on traversal. */
export const apiContract = {
  parse: (data: unknown): Doc => contract.parse(data),
  resolve: (doc: Doc, input: unknown): z.output<typeof schema> => {
    const value = schema.parse(input);
    if (!value.$ref) return value;
    const name = required(value.$ref.split("/").pop());
    return required(doc.components.schemas[name]);
  },
  requestFields: (op: z.output<typeof operation>): Record<string, unknown> =>
    required(op.requestBody?.content["application/json"]?.schema.properties),
} as const;
