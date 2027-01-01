export type ErrorKind =
  | "missing_home"
  | "not_found"
  | "forbidden"
  | "server_error"
  | "empty"
  | "method_not_allowed"
  | "bad_request";

export const ERRORS: Record<
  ErrorKind,
  { status: number; title: string; heading: string; message: string }
> = {
  missing_home: {
    status: 404,
    title: "No home page",
    heading: "No home page published",
    message:
      "The site owner can select a default page in Files or publish an index.html file at the site root.",
  },
  not_found: {
    status: 404,
    title: "Page not found",
    heading: "Page not found",
    message: "There is nothing at this address.",
  },
  forbidden: {
    status: 403,
    title: "No access",
    heading: "You don't have access",
    message:
      "This page is private and your email isn't on its list. Ask the owner to share it with you.",
  },
  server_error: {
    status: 500,
    title: "Something went wrong",
    heading: "Something went wrong",
    message: "We couldn't load this page. Try again in a moment.",
  },
  empty: {
    status: 404,
    title: "Nothing published yet",
    heading: "Nothing published yet",
    message: "This site exists but has no content yet. Check back soon.",
  },
  method_not_allowed: {
    status: 405,
    title: "Method not allowed",
    heading: "Method not allowed",
    message: "This address only answers GET and HEAD requests.",
  },
  bad_request: {
    status: 400,
    title: "Bad request",
    heading: "Bad request",
    message: "We couldn't read this address.",
  },
};

/** Return the HTTP status for a hosted page error. */
export const errorStatus = (kind: ErrorKind): number => ERRORS[kind].status;
