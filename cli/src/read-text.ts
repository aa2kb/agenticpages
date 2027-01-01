/** The text of an answer, or "" when the connection broke before the end. */
export async function readText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch (error) {
    // What fetch throws when the connection breaks halfway.
    if (error instanceof TypeError || error instanceof DOMException) return "";
    throw error;
  }
}
