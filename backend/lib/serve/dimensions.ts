function deviceLabel(ua: string): string {
  const tablet = /iPad|Tablet|Macintosh.*Mobile|Android(?!.*Mobile)/i.test(ua);
  const mobile = /Mobi|iPhone|iPod|Windows Phone/i.test(ua);
  const desktop = /Windows|Macintosh|X11|Linux|CrOS/i.test(ua);

  if (tablet) return "Tablet";
  if (mobile) return "Mobile";
  return desktop ? "Desktop" : "Unknown";
}
function browserLabel(ua: string): string {
  const match = /(Edg(?:A|iOS)?|OPR|Firefox|FxiOS|Chrome|CriOS|Version)\/(\d{1,3})/;
  const found = /(?:Edg(?:A|iOS)?|OPR)\//.test(ua)
    ? /(Edg(?:A|iOS)?|OPR)\/(\d{1,3})/.exec(ua)
    : match.exec(ua);
  const names: Record<string, string> = {
    Edg: "Edge",
    EdgA: "Edge",
    EdgiOS: "Edge",
    OPR: "Opera",
    FxiOS: "Firefox",
    CriOS: "Chrome",
    Version: "Safari",
  };

  return found?.[1] ? `${names[found[1]] ?? found[1]} ${found[2]}` : "Other";
}
function platformLabel(ua: string): string {
  if (/iPhone|iPad|iPod|Macintosh.*Mobile/i.test(ua)) return "iOS";
  if (ua.includes("Android")) return "Android";
  if (ua.includes("Windows")) return "Windows";
  if (ua.includes("Macintosh")) return "macOS";
  return ua.includes("Linux") ? "Linux" : "Other";
}
function label(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}
/** Collect device, browser, language and location labels for a visit. */
export function dimensions(req: Request): {
  device: string;
  browser: string;
  platform: string;
  country: string | null;
  region: string | null;
  city: string | null;
  language: string | null;
} {
  const ua = req.headers.get("user-agent") ?? "";

  const cf = req.cf;
  return {
    device: deviceLabel(ua),
    browser: browserLabel(ua),
    platform: platformLabel(ua),
    country: label(cf?.country),
    region: label(cf?.region),
    city: label(cf?.city),
    language:
      req.headers
        .get("accept-language")
        ?.match(/^[a-z]{2,3}\b/i)?.[0]
        ?.toLowerCase() ?? null,
  };
}
