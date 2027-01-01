import { z } from "./openapi";

const maxBytes = 64 * 1024;
const maxEncoded = 4 * Math.ceil(maxBytes / 3) + 24;

// Only inline raster images. The reader must never fetch an admin-supplied remote URL
// or interpret a logo as markup. Check the file signature as well as the MIME label.
function validLogo(value: string): boolean {
  if (value.length > maxEncoded) return false;
  const parts = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  const encoded = parts?.[2];
  const format = parts?.[1];
  if (!encoded || !format || encoded.length % 4 !== 0) return false;
  const data = atob(encoded);
  return (
    data.length <= maxBytes &&
    data.length >= 24 &&
    btoa(data) === encoded &&
    hasLogoSignature(format, data)
  );
}
function hasLogoSignature(format: string, data: string): boolean {
  switch (format) {
    case "png": {
      return (
        data.startsWith("\u0089PNG\r\n\u001A\n\u0000\u0000\u0000\u000DIHDR") &&
        data.includes("IDAT") &&
        data.endsWith("IEND\u00AEB\u0060\u0082")
      );
    }
    case "jpeg": {
      return (
        data.startsWith("\u00FF\u00D8\u00FF") &&
        data.includes("\u00FF\u00DA") &&
        data.endsWith("\u00FF\u00D9")
      );
    }
    case "webp": {
      return (
        data.startsWith("RIFF") && ["WEBPVP8 ", "WEBPVP8L", "WEBPVP8X"].includes(data.slice(8, 16))
      );
    }
    default: {
      return false;
    }
  }
}

export const headerLogo = z
  .string()
  .max(maxEncoded)
  .refine(validLogo, "Use a PNG, JPEG or WebP data URL up to 64 KiB.")
  .nullable()
  .openapi({
    description:
      "Base64 PNG, JPEG or WebP. Maximum 64 KiB decoded. Recommended 320 × 64 px. Null resets.",
  });
export const headerColor = z
  .string()
  .max(7)
  .regex(/^#[0-9a-fA-F]{6}$/, "Use a six-digit color such as #0E1833.")
  .nullable()
  .openapi({ description: "Six-digit #RRGGBB color. Null restores the default." });
