import { expect, it } from "vitest";

import { getDoc, opDoc } from "../support/contract-helpers";
import { makeHarness } from "../support/harness";
import { apiContract } from "../support/read-contract";
import type { Doc } from "../support/read-contract";

/** True when the schema, or one of its choices, accepts null. */
function allowsNull(doc: Doc, input: unknown): boolean {
  const schema = apiContract.resolve(doc, input);
  const choices = [...(schema.anyOf ?? []), ...(schema.oneOf ?? [])];
  return [schema.type].flat().includes("null") || choices.some((choice) => allowsNull(doc, choice));
}

/** Every `allOf` in the document, with its place. */
function findCombined(value: unknown, place = ""): { place: string; parts: unknown[] }[] {
  if (value === null || typeof value !== "object") return [];
  const found = Object.entries(value).flatMap(([key, part]) =>
    findCombined(part, `${place}/${key}`),
  );
  return "allOf" in value && Array.isArray(value.allOf)
    ? [{ place, parts: value.allOf }, ...found]
    : found;
}

it("keeps null out of every shared schema", async () => {
  const doc = await getDoc(makeHarness());
  const nullable = Object.keys(doc.components.schemas).filter((name) =>
    allowsNull(doc, { $ref: `#/components/schemas/${name}` }),
  );
  expect(nullable).toEqual([]);
});

it("never offers null in a field whose shared schema refuses it", async () => {
  const doc = await getDoc(makeHarness());
  const combined = findCombined(doc);
  expect(combined.length).toBeGreaterThan(0);
  const wrong = combined.filter(({ parts }) => parts.some((part) => allowsNull(doc, part)));
  expect(wrong.map(({ place }) => place)).toEqual([]);
});

it("says which fields can be null next to their shared schema", async () => {
  const doc = await getDoc(makeHarness());
  const orNull = (name: string): Record<string, unknown> => ({
    anyOf: [{ $ref: `#/components/schemas/${name}` }, { type: "null" }],
  });
  expect(doc.components.schemas.Visitor?.properties?.lastPage).toEqual(orNull("PageRef"));
  const list = opDoc(doc, "listPages").responses[200]?.content?.["application/json"]?.schema;
  expect(list?.properties?.folder).toMatchObject(orNull("Folder"));
  expect(list?.properties?.folders).toMatchObject({
    items: { $ref: "#/components/schemas/Folder" },
  });
});
