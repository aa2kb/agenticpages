import { once } from "node:events";
import { createServer } from "node:net";

/** A loopback port that is free now, so that test runs at the same time never share a server. */
export async function freePort(): Promise<number> {
  const server = createServer();
  await once(server.listen(0, "127.0.0.1"), "listening");
  const address = server.address();
  server.close();
  await once(server, "close");
  if (address === null || typeof address === "string") throw new Error("No free port found");
  return address.port;
}
