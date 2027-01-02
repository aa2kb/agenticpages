/** The name of the MCP tool for an operation: `listSites` becomes `list_sites`. */
export const toolName = (operationId: string): string =>
  operationId
    .replaceAll(/([a-z0-9])([A-Z])/gu, "$1_$2")
    .replaceAll(/[^a-zA-Z0-9]+/gu, "_")
    .toLowerCase();
