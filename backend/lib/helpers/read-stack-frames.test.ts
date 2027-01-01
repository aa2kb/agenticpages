import { expect, it } from "vitest";

import { readStackFrames } from "./read-stack-frames";

it("keeps where an error was thrown and leaves out its message", () => {
  const error = new Error("Failed query\nparams: ann@example.com");
  const frames = readStackFrames(error);
  expect(frames).toContain("read-stack-frames.test.ts");
  expect(frames).not.toContain("ann@example.com");
  expect(frames).not.toContain("Failed query");
});

it("is empty without a stack", () => {
  const error = new Error("No stack");
  delete error.stack;
  expect(readStackFrames(error)).toBe("");
});
