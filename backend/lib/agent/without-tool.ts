const NEW_SECRET = "The answer holds a new secret, which a person must create and keep.";
const SIGN_IN = "A step of signing in, before there is a key. A person approves it in the browser.";

/** The API operations with a CLI command that are not MCP tools, each with the reason. */
export const OPERATIONS_WITHOUT_TOOL = {
  approveDeviceConnect: SIGN_IN,
  authorizeConnect: SIGN_IN,
  createApiKey: NEW_SECRET,
  createApp: NEW_SECRET,
  exchangeConnectCode: SIGN_IN,
  getConnectAppInfo: SIGN_IN,
  lookupDeviceConnect: SIGN_IN,
  pollDeviceConnect: SIGN_IN,
  previewFile:
    "The answer is the file itself. Tools answer with text, which would damage binary files.",
  putFile: "The body is the raw file. `publish_site` stores files, also in an existing `version`.",
  resetAppCredentials: NEW_SECRET,
  startDeviceConnect: SIGN_IN,
  uploadFiles:
    "The body is a multipart upload. `publish_site` stores files, also in an existing `version`.",
} as const satisfies Readonly<Record<string, string>>;

const SITE_ARGUMENT = "The `site` argument takes its place: the id, the address or the name.";

/** The inputs of an operation that its MCP tool does not take under the same name, each with the reason. */
export const INPUTS_WITHOUT_ARGUMENT = {
  getSite: { id: SITE_ARGUMENT },
  setSiteAccess: { id: SITE_ARGUMENT },
  viewPage: {
    track: "An agent that checks a page is not a reader, so the tool never counts a view.",
  },
} as const satisfies Readonly<Record<string, Readonly<Record<string, string>>>>;
