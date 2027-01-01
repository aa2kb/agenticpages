import type { MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";

import { HttpError } from "../helpers/errors";
import type { AppEnv } from "../types";

const MAX_MEGABYTES = 5;
const BYTES_PER_MEGABYTE = 1_048_576;
const PAYLOAD_TOO_LARGE = 413;

/** These read and limit their own bodies: they carry the bytes of files. */
const UPLOAD_PATHS = [
  /^\/api\/sites\/[^/]+\/versions\/[^/]+\/upload$/u,
  /^\/api\/sites\/[^/]+\/versions\/[^/]+\/files\/.+$/u,
];

const limitBody: MiddlewareHandler<AppEnv> = bodyLimit({
  maxSize: MAX_MEGABYTES * BYTES_PER_MEGABYTE,
  onError: () => {
    throw new HttpError(
      PAYLOAD_TOO_LARGE,
      "payload_too_large",
      `The request body is larger than ${MAX_MEGABYTES} MB`,
    );
  },
});

/** One cap for every JSON body. */
export const limitJsonBody: MiddlewareHandler<AppEnv> = async (c, next) =>
  UPLOAD_PATHS.some((path) => path.test(c.req.path)) ? next() : limitBody(c, next);
