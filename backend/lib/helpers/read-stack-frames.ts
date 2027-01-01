/** How many frames a log line keeps. */
const MAX_FRAMES = 5;

/** Where in our code an error was thrown: its innermost stack frames, without the message above them. */
export function readStackFrames(error: Error): string {
  const lines = (error.stack ?? "").split("\n").map((line) => line.trim());
  // A message can have several lines, so only lines that look like a frame count.
  const frames = lines.filter((line) => /^at .+:\d+:\d+\)?$/u.test(line));
  return frames.slice(0, MAX_FRAMES).join(" | ");
}
