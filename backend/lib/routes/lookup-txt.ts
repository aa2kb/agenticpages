import { z } from "../helpers/openapi";

const TXT_RECORD = 16;
const lookupAnswer = z.object({
  Answer: z.array(z.object({ type: z.number(), data: z.string() })).optional(),
});
/** TXT values at a DNS name, through DNS over HTTPS. */
export async function lookupTxt(name: string): Promise<string[]> {
  const res = await fetch(
    `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=TXT`,
    { headers: { accept: "application/dns-json" } },
  );
  if (!res.ok) throw new Error(`DNS lookup failed (${res.status})`);
  const data = lookupAnswer.parse(await res.json());
  return (data.Answer ?? [])
    .filter((a) => a.type === TXT_RECORD)
    .map((a) => a.data.replaceAll(/^"|"$/g, "").replaceAll(/"\s*"/g, ""));
}
