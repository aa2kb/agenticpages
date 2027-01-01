import { MCP_PROTOCOLS } from "./mcp-protocols";

const supported: ReadonlySet<string> = new Set(MCP_PROTOCOLS);

/** Do we speak this version of the Model Context Protocol? */
export function isSupportedProtocol(version: string): boolean {
  return supported.has(version);
}
