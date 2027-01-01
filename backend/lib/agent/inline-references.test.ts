import { describe, expect, it } from "vitest";

import type { OpenApiDocument } from "../openapi/open-api-types";
import { inlineReferences } from "./inline-references";

const DOC: OpenApiDocument = {
  components: { schemas: { Access: { enum: ["private", "public"], type: "string" } } },
  paths: {},
};

describe("inlineReferences", () => {
  it("replaces a reference and keeps the choices and the required fields as text", () => {
    const schema = {
      properties: { access: { $ref: "#/components/schemas/Access" } },
      required: ["access"],
      type: "object",
    };
    expect(inlineReferences(DOC, schema)).toStrictEqual({
      properties: { access: { enum: ["private", "public"], type: "string" } },
      required: ["access"],
      type: "object",
    });
  });
});
