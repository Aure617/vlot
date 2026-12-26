import { XMLParser } from "fast-xml-parser";
import { getText, ImportError } from "./net.ts";
import type { Episode } from "../../shared/types.ts";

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
/** The browser only shows pictures from secure addresses. */
const pictureOf = (u: string) => httpOnly(u).replace(/^http:/i, "https:") || null;

/** Live blogs and video pages have no story to retell. */
const LIVE = /liveblog|\/live\/|\/video\/|\/kijk\//i;

export interface Entry { title: string; link: string; summary: string; date: string | null; image: string | null; audio: string; duration: string; live: boolean }

export interface Feed { title: string; image: string | null; entries: Entry[] }

export function parseFeed(text: string): Feed {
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
      image: pictureOf(list<any>(channel["itunes:image"])[0]?.["@href"] ?? str(list<any>(channel.image)[0]?.url)),
      entries: list<any>(channel.item).map((i) => {
        const media = list<any>(i["media:content"])[0]?.["@url"] ?? "";
        const enclosures = list<any>(i.enclosure);
        const audio = enclosures.find((e) => /audio|video/.test(e["@type"] ?? "") || /\.(mp3|m4a|mp4)(\?|$)/i.test(e["@url"] ?? ""));
        const picture = enclosures.find((e) => /image/.test(e["@type"] ?? ""))?.["@url"];
        return { title: strip(str(i.title)), link: httpOnly(str(i.link)), summary: short(strip(str(i.description)), 220), date: iso(str(i.pubDate)), image: pictureOf(picture ?? i["itunes:image"]?.["@href"] ?? (audio ? "" : media)), audio: httpOnly(audio?.["@url"] ?? ""), duration: str(i["itunes:duration"]), live: LIVE.test(str(i.link)) };
      }),
    };
  }
  const feed = doc.feed;
  if (feed) {
    return {
      title: strip(str(feed.title)),
      image: null,
      entries: list<any>(feed.entry).map((e) => {
        const links = list<any>(e.link);
        const page = links.find((l) => (l["@rel"] ?? "alternate") === "alternate" && /html/.test(l["@type"] ?? "html")) ?? links[0];
        // YouTube puts the picture and the description of a video in a group of their own.
        const video = e["media:group"];
        const image = links.find((l) => /image/.test(l["@type"] ?? ""))?.["@href"] ?? list<any>(video?.["media:thumbnail"])[0]?.["@url"];
        return { title: strip(str(e.title)), link: httpOnly(page?.["@href"] ?? str(e.id)), summary: short(strip(str(e.summary ?? video?.["media:description"])), 220), date: iso(str(e.published) || str(e.updated)), image: image ? pictureOf(image) : null, audio: "", duration: "", live: links.some((l) => LIVE.test(l["@href"] ?? "")) };
      }),
    };
  }
  throw new ImportError("not-a-feed");
}

export async function episodes(link: string): Promise<{ title: string; image: string | null; episodes: Episode[] }> {
  const { text } = await getText(link, "application/rss+xml, application/xml, text/xml, */*", 30_000_000);
  const feed = parseFeed(text);
  const found = feed.entries.filter((e) => e.audio).slice(0, 40);
  if (!found.length) throw new ImportError("no-episodes");
  return { title: feed.title, image: feed.image, episodes: found.map((e) => ({ title: e.title, url: e.audio, date: e.date, duration: e.duration, summary: e.summary })) };
}
