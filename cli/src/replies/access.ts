import { check } from "./check";

const isPage = check.object({
  total: check.number,
  page: check.number,
  limit: check.number,
  pages: check.number,
});
const isKey = check.object({
  id: check.text,
  name: check.text,
  prefix: check.text,
  kind: check.text,
  appName: check.nullable(check.text),
  lastUsedAt: check.nullable(check.text),
  createdAt: check.text,
});
/** Fields used by access commands. Additional fields pass through unchanged. */
export const accessReplies = {
  keysCreate: check.object({ apiKey: check.text, key: check.object({ id: check.text }) }),
  keysList: check.object({ keys: check.list(isKey) }),
  connectAppInfo: check.object({ name: check.text, appId: check.text, callbackUrl: check.text }),
  connectAuthorize: check.object({
    code: check.text,
    callbackUrl: check.text,
    redirectUrl: check.text,
  }),
  connectExchange: check.object({
    apiKey: check.text,
    user: check.object({ id: check.text, email: check.text }),
  }),
  connectList: check.object({ connections: check.list(isKey) }),
  connectDeviceShow: check.object({
    clientName: check.text,
    userCode: check.text,
    status: check.text,
    expiresAt: check.text,
  }),
  appsList: check.object({
    apps: check.list(
      check.object({
        id: check.text,
        name: check.text,
        appId: check.text,
        callbackUrl: check.text,
      }),
    ),
  }),
  appsCreate: check.object({
    app: check.object({ id: check.text, appId: check.text, name: check.text }),
    appSecret: check.text,
  }),
  appsUpdate: check.object({ app: check.object({ name: check.text, callbackUrl: check.text }) }),
  appsReset: check.object({ app: check.object({ appId: check.text }), appSecret: check.text }),
  usersList: check.object({
    users: check.list(
      check.object({
        id: check.text,
        email: check.text,
        isAdmin: check.boolean,
        createdAt: check.text,
      }),
    ),
    page: isPage,
  }),
  usersAdmin: check.object({ user: check.object({ email: check.text, isAdmin: check.boolean }) }),
} as const;
