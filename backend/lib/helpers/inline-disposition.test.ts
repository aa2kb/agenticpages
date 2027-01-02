import { expect, it } from "vitest";

import { inlineDisposition } from "./inline-disposition";

it("keeps a plain name as it is", () => {
  expect(inlineDisposition("Q1 plan (final).pptx")).toBe('inline; filename="Q1 plan (final).pptx"');
});

it("adds the encoded name when a character cannot stand in the plain one", () => {
  expect(inlineDisposition("Pläne 🚀 (neu)*'.pptx")).toBe(
    `inline; filename="Pl_ne _ (neu)*'.pptx"; filename*=UTF-8''Pl%C3%A4ne%20%F0%9F%9A%80%20%28neu%29%2A%27.pptx`,
  );
});

it("never lets a name end the quoted text or start a new header line", () => {
  expect(inlineDisposition('a"; x=\\\r\nb.pptx')).toBe(
    `inline; filename="a_; x=___b.pptx"; filename*=UTF-8''a%22%3B%20x%3D%5C%0D%0Ab.pptx`,
  );
});
