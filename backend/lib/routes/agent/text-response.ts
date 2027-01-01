import { z } from "../../helpers/openapi";

type TextType = "text/plain" | "text/markdown" | "text/x-shellscript" | "text/javascript";
type TextResponse = {
  content: Partial<Record<TextType, { schema: z.ZodString }>>;
  description: string;
};

/** Describes an answer that is a text file. */
export function textResponse(description: string, type: TextType): TextResponse {
  return { description, content: { [type]: { schema: z.string() } } };
}
