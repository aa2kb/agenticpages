import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";

/** Stream the file through SHA-256 before upload. */
export async function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(path)
      .on("data", (chunk) => {
        hash.update(chunk);
      })
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")));
  });
}
