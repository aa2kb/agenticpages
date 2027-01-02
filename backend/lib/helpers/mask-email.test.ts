import { expect, it } from "vitest";

import { maskEmail } from "./mask-email";

it.each([
  ["guest@example.org", "g•••@e•••.org"],
  ["a@b.co", "a•••@b•••.co"],
  ["first.last+tag@mail.office.example.co.uk", "f•••@m•••.uk"],
])("masks %s", (email, masked) => {
  expect(maskEmail(email)).toBe(masked);
});
