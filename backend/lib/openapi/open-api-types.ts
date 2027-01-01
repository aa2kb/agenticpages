import type { HTTP_METHODS } from "./http-methods";

/** A JSON schema as it appears in the generated document. */
export type OpenApiSchema = {
  $ref?: string;
  allOf?: OpenApiSchema[];
  anyOf?: OpenApiSchema[];
  const?: unknown;
  default?: unknown;
  enum?: unknown[];
  example?: unknown;
  examples?: unknown[];
  format?: string;
  items?: OpenApiSchema;
  maxLength?: number;
  minimum?: number;
  oneOf?: OpenApiSchema[];
  properties?: Record<string, OpenApiSchema>;
  required?: string[];
  type?: string | string[];
};

/** A body in one content type. */
export type OpenApiMedia = { example?: unknown; schema?: OpenApiSchema };

/** A parameter of an operation. */
export type OpenApiParameter = {
  $ref?: string;
  description?: string;
  example?: unknown;
  in?: string;
  name?: string;
  required?: boolean;
  schema?: OpenApiSchema;
};

/** A header of a response. */
export type OpenApiHeader = { $ref?: string; description?: string; schema?: OpenApiSchema };

/** One answer of an operation. */
export type OpenApiResponse = {
  $ref?: string;
  content?: Record<string, OpenApiMedia>;
  description?: string;
  headers?: Record<string, OpenApiHeader>;
};

/** An example call in the API reference. */
export type OpenApiCodeSample = { label: string; lang: string; source: string };

/** One operation, with the fields that `defineOp` adds. */
export type OpenApiOperation = {
  description?: string;
  operationId?: string;
  parameters?: OpenApiParameter[];
  requestBody?: { $ref?: string; content?: Record<string, OpenApiMedia>; required?: boolean };
  responses?: Record<string, OpenApiResponse>;
  summary?: string;
  tags?: string[];
  "x-access"?: string;
  "x-cli"?: string;
  "x-codeSamples"?: OpenApiCodeSample[];
};

/** The operations of one path. */
export type OpenApiPath = Partial<Record<(typeof HTTP_METHODS)[number], OpenApiOperation>>;

/** The parts of the OpenAPI document that we read or add to. */
export type OpenApiDocument = {
  components?: { schemas?: Record<string, OpenApiSchema> };
  info?: { description?: string; title?: string; version?: string };
  paths?: Record<string, OpenApiPath>;
};
