/** Fetches pages and audio that the user links to, without letting a link reach this machine's own network. */
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

const blocked = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) blocked.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["64:ff9b::", 96]] as const) blocked.addSubnet(net, bits, "ipv6");

export function isPrivate(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (mapped) return blocked.check(mapped, "ipv4");
  return blocked.check(address, isIP(address) === 6 ? "ipv6" : "ipv4");
}

export class ImportError extends Error {}

async function assertPublic(url: URL) {
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new ImportError("bad-link");
  if (process.env.VLOT_ALLOW_PRIVATE_IMPORTS === "1") return;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const found = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (!found.length) throw new ImportError("unreachable");
  if (found.some((a) => isPrivate(a.address))) throw new ImportError("bad-link");
}

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";

/** Follows redirects by hand so that every hop is checked. */
export async function get(link: string, accept = "text/html,application/xhtml+xml,*/*;q=0.8", timeoutMs = 25_000): Promise<{ res: Response; url: string }> {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    throw new ImportError("bad-link");
  }
  for (let hop = 0; hop < 8; hop++) {
    await assertPublic(url);
    let res: Response;
    try {
      res = await fetch(url, { redirect: "manual", headers: { "user-agent": UA, accept, "accept-language": "nl-BE,nl;q=0.9" }, signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      throw new ImportError("unreachable");
    }
    const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!next) {
      if (res.status === 401 || res.status === 402 || res.status === 403) throw new ImportError("refused");
      if (!res.ok) throw new ImportError("unreachable");
      return { res, url: url.href };
    }
    await res.body?.cancel();
    url = new URL(next, url);
  }
  throw new ImportError("unreachable");
}

export async function getText(link: string, accept?: string, limit = 8_000_000) {
  const { res, url } = await get(link, accept);
  const bytes = await read(res, limit);
  const type = res.headers.get("content-type") ?? "";
  const charset = /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(bytes.subarray(0, 2048).toString("latin1"))?.[1] ?? "utf-8";
  let text: string;
  try {
    text = new TextDecoder(charset).decode(bytes);
  } catch {
    text = bytes.toString("utf8");
  }
  return { text, url, type };
}

export async function read(res: Response, limit: number): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += c.length;
    if (size > limit) throw new ImportError("too-big");
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}
