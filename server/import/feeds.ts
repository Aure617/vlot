import { XMLParser } from "fast-xml-parser";
import { getText, ImportError } from "./net.ts";
import type { Episode, Suggestion } from "../../shared/types.ts";

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", textNodeName: "#", processEntities: true, htmlEntities: true });
const list = <T>(x: T | T[] | undefined): T[] => (x === undefined ? [] : Array.isArray(x) ? x : [x]);
const str = (x: any): string => (x === undefined || x === null ? "" : typeof x === "object" ? str(x["#"]) : String(x)).trim();
const ENTITIES: Record<string, string> = { amp: "&", apos: "'", quot: '"', nbsp: " ", lt: "‹", gt: "›", "#39": "'", "#039": "'" };
const strip = (s: string) => s.replace(/<[^>]*>/g, " ").replace(/&(#?\w+);/g, (m, e) => ENTITIES[e] ?? m).replace(/\s+/g, " ").trim();
const short = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, s.lastIndexOf(" ", n))}…`);
const iso = (s: string) => {
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};
const httpOnly = (u: string) => (/^https?:\/\//i.test(u) ? u : "");

/** Live blogs and video pages have no story to retell. */
const LIVE = /liveblog|\/live\/|\/video\/|\/kijk\//i;

interface Entry { title: string; link: string; summary: string; date: string | null; image: string | null; audio: string; duration: string; live: boolean }

export function parseFeed(text: string): { title: string; entries: Entry[] } {
  let doc: any;
  try {
    doc = xml.parse(text);
  } catch {
    throw new ImportError("not-a-feed");
  }
  const channel = doc.rss?.channel;
  if (channel) {
    return {
      title: strip(str(channel.title)),
      entries: list<any>(channel.item).map((i) => {
        const media = list<any>(i["media:content"])[0]?.["@url"] ?? "";
        const enclosures = list<any>(i.enclosure);
        const audio = enclosures.find((e) => /audio|video/.test(e["@type"] ?? "") || /\.(mp3|m4a|mp4)(\?|$)/i.test(e["@url"] ?? ""));
        const picture = enclosures.find((e) => /image/.test(e["@type"] ?? ""))?.["@url"];
        return { title: strip(str(i.title)), link: httpOnly(str(i.link)), summary: short(strip(str(i.description)), 220), date: iso(str(i.pubDate)), image: httpOnly(picture ?? media) || null, audio: httpOnly(audio?.["@url"] ?? ""), duration: str(i["itunes:duration"]), live: LIVE.test(str(i.link)) };
      }),
    };
  }
  const feed = doc.feed;
  if (feed) {
    return {
      title: strip(str(feed.title)),
      entries: list<any>(feed.entry).map((e) => {
        const links = list<any>(e.link);
        const page = links.find((l) => (l["@rel"] ?? "alternate") === "alternate" && /html/.test(l["@type"] ?? "html")) ?? links[0];
        const image = links.find((l) => /image/.test(l["@type"] ?? ""))?.["@href"];
        return { title: strip(str(e.title)), link: httpOnly(page?.["@href"] ?? str(e.id)), summary: short(strip(str(e.summary)), 220), date: iso(str(e.published) || str(e.updated)), image: image ? httpOnly(image) : null, audio: "", duration: "", live: links.some((l) => LIVE.test(l["@href"] ?? "")) };
      }),
    };
  }
  throw new ImportError("not-a-feed");
}

const cache = new Map<string, { at: number; items: Suggestion[] }>();

/** Today's articles from the learner's news feeds, mixed so one site does not fill the page. */
export async function suggestions(feeds: string[]): Promise<{ items: Suggestion[]; failed: string[] }> {
  const failed: string[] = [];
  const perFeed = await Promise.all(feeds.map(async (url) => {
    const hit = cache.get(url);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.items;
    try {
      const { text } = await getText(url, "application/rss+xml, application/atom+xml, application/xml, text/xml");
      const feed = parseFeed(text);
      const items = feed.entries
        .filter((e) => e.link && e.title && !e.live)
        .slice(0, 20)
        .map((e): Suggestion => ({ title: e.title, url: e.link.replace(/\.rss\.xml$/, "/"), source: feed.title.replace(/:.*$/, "") || new URL(url).hostname, summary: e.summary, date: e.date, image: e.image }));
      cache.set(url, { at: Date.now(), items });
      return items;
    } catch {
      failed.push(url);
      return hit?.items ?? [];
    }
  }));
  const items: Suggestion[] = [];
  for (let i = 0; items.length < 24 && perFeed.some((f) => f[i]); i++) for (const f of perFeed) if (f[i]) items.push(f[i]!);
  return { items, failed };
}

export async function episodes(link: string): Promise<{ title: string; episodes: Episode[] }> {
  const { text } = await getText(link, "application/rss+xml, application/xml, text/xml, */*", 30_000_000);
  const feed = parseFeed(text);
  const found = feed.entries.filter((e) => e.audio).slice(0, 40);
  if (!found.length) throw new ImportError("no-episodes");
  return { title: feed.title, episodes: found.map((e) => ({ title: e.title, url: e.audio, date: e.date, duration: e.duration, summary: e.summary })) };
}
