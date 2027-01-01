import { isRecord } from "../helpers/is-record";
import type { OpenApiDocument, OpenApiOperation } from "../openapi/open-api-types";
import { inlineReferences } from "./inline-references";
import type { JsonSchema } from "./tool-types";

/** How the arguments of a tool become an API call. */
export type ToolInput = {
  /** The JSON body: made of these arguments, the single argument `body`, or none. */
  readonly body: readonly string[] | "whole" | "none";
  readonly pathNames: readonly string[];
  readonly properties: Record<string, unknown>;
  readonly queryNames: readonly string[];
  readonly required: readonly string[];
};

type BodyInput = Pick<ToolInput, "body" | "properties" | "required">;

type ParameterInput = {
  readonly name: string;
  readonly place: "path" | "query";
  readonly property: JsonSchema;
  readonly required: boolean;
};

const NO_BODY: BodyInput = { body: "none", properties: {}, required: [] };

function readParameters(doc: OpenApiDocument, operation: OpenApiOperation): ParameterInput[] {
  return (operation.parameters ?? []).flatMap((parameter) => {
    const { description, in: place, name, required, schema } = parameter;
    if (name === undefined || (place !== "path" && place !== "query")) return [];
    const property: JsonSchema = {
      ...inlineReferences(doc, schema),
      ...(description !== undefined && description !== "" && { description }),
    };
    return [{ name, place, property, required: place === "path" || required === true }];
  });
}

/** The fields of the body become arguments, unless one has the name of a parameter: then `body` holds them all. */
function readBody(
  doc: OpenApiDocument,
  operation: OpenApiOperation,
  taken: ReadonlySet<string>,
): BodyInput {
  const body = operation.requestBody;
  const original = body?.content?.["application/json"]?.schema;
  if (original === undefined) return NO_BODY;
  const schema = inlineReferences(doc, original);
  const { properties, required } = schema;
  if (!isRecord(properties) || Object.keys(properties).some((name) => taken.has(name))) {
    return {
      body: "whole",
      properties: { body: schema },
      required: body?.required === true ? ["body"] : [],
    };
  }
  const names: unknown[] = Array.isArray(required) ? required : [];
  return {
    body: Object.keys(properties),
    properties,
    required: names.filter((name) => typeof name === "string"),
  };
}

/** Reads which arguments a tool for this operation takes. */
export function readToolInput(doc: OpenApiDocument, operation: OpenApiOperation): ToolInput {
  const parameters = readParameters(doc, operation);
  const body = readBody(doc, operation, new Set(parameters.map(({ name }) => name)));
  const listNames = (wanted: string): string[] =>
    parameters.filter(({ place }) => place === wanted).map(({ name }) => name);
  return {
    body: body.body,
    pathNames: listNames("path"),
    properties: {
      ...Object.fromEntries(parameters.map(({ name, property }) => [name, property])),
      ...body.properties,
    },
    queryNames: listNames("query"),
    required: [
      ...new Set([
        ...parameters.filter(({ required }) => required).map(({ name }) => name),
        ...body.required,
      ]),
    ],
  };
}
