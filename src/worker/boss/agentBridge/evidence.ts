// A finished task's proof. A link is fetched only from a public https address, redirect by redirect, small and short.
export interface Evidence { kind: "link" | "text" | "number_with_source"; value: string; source?: string }

const MAX_BYTES = 1_048_576;
const PRIVATE_SUFFIX = /(^|\.)(localhost|local|internal|lan|home|corp|arpa|test|invalid|example)$/;

/** Boss OS's own host: never evidence, and never fetched. */
export const OWN_HOSTS = ["boss.sequoiataylor.com"];
/** This Worker on workers.dev (its name is boss-os), its environments and version addresses included. */
const OWN_WORKER = /(^|-)boss-os(-[a-z0-9]+)*\.[a-z0-9-]+\.workers\.dev$/;

/** A public https hostname: never an IP, a local name, a login in the address or our own Worker. */
export function publicLink(value: string, own: string[] = []): URL | null {
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return null;
  if (!host.includes(".") || host.startsWith("[") || /^[\d.]+$/.test(host) || PRIVATE_SUFFIX.test(host)) return null;
  if (own.includes(host) || OWN_WORKER.test(host)) return null;
  return url;
}

/** The page's text; "" when it could not be read; null when the link (or a redirect) is not allowed. */
export async function readLink(value: string, own: string[], fetcher: typeof fetch = fetch): Promise<string | null> {
  let url = publicLink(value, own);
  const stop = AbortSignal.timeout(10_000);
  try {
    for (let hop = 0; url && hop <= 3; hop++) {
      const res = await fetcher(url.toString(), { redirect: "manual", signal: stop, headers: { "user-agent": "boss-os-agent-bridge" } });
      const next = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && next) { url = publicLink(new URL(next, url).toString(), own); continue; }
      if (!res.ok || !res.body) return "";
      const reader = res.body.getReader();
      const parts: string[] = [];
      const decode = new TextDecoder();
      let size = 0;
      while (size < MAX_BYTES) {
        const { done, value: chunk } = await reader.read();
        if (done) break;
        size += chunk.byteLength;
        parts.push(decode.decode(chunk, { stream: true }));
      }
      await reader.cancel().catch(() => {});
      return parts.join("").slice(0, 20_000);
    }
    return null;
  } catch { return ""; }
}
