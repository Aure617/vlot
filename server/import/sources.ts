/** The news sites, podcasts and YouTube channels the learner follows, and what is new there. */
import { config } from "../config.ts";
import { saveSettings, settings } from "../db.ts";
import { isYoutube } from "./article.ts";
import { parseFeed, type Feed } from "./feeds.ts";
import { getText, ImportError } from "./net.ts";
import { findPodcast, plain } from "./podcasts.ts";
import { channelOf } from "./youtube.ts";
import type { Show, Source, SourceNews, Suggestion } from "../../shared/types.ts";

const XML = "application/rss+xml, application/atom+xml, application/xml, text/xml, */*";
const readFeed = async (url: string) => parseFeed((await getText(url, XML, 30_000_000)).text);

const isPodcast = (feed: Feed) => feed.entries.length > 0 && feed.entries.filter((e) => e.audio).length >= feed.entries.length / 2;
/** "VRT NWS: nieuws" and "Bruzz - Actua" are sections of a site. The site is what he knows. */
const siteName = (title: string) => title.replace(/(:|\s[-–|]).*$/, "").trim();

async function fromYoutube(link: string): Promise<Source> {
  const url = new URL(link);
  const feeds = `${config.youtubeUrl}/feeds/videos.xml`;
  const listed = url.searchParams.get("list");
  const known = /^\/channel\/(UC[\w-]+)/.exec(url.pathname)?.[1] ?? (url.pathname === "/feeds/videos.xml" ? url.searchParams.get("channel_id") : null);
  if (known || (listed && url.pathname === "/playlist") || url.searchParams.get("playlist_id")) {
    const feed = known ? `${feeds}?channel_id=${encodeURIComponent(known)}` : `${feeds}?playlist_id=${encodeURIComponent(listed ?? url.searchParams.get("playlist_id")!)}`;
    return { kind: "youtube", title: (await readFeed(feed)).title || "YouTube", feed, image: null };
  }
  const channel = await channelOf(link);
  return { kind: "youtube", title: channel.title, feed: `${feeds}?channel_id=${encodeURIComponent(channel.id)}`, image: channel.image };
}

async function fromPodcast(query: string): Promise<Source | Show[]> {
  let link = query;
  if (/^https?:/i.test(query)) {
    // A link to one episode stands for its podcast here.
    const url = new URL(query);
    url.searchParams.delete("i");
    link = url.href;
  }
  const found = await findPodcast(link);
  if (found.kind === "show") return { kind: "podcast", title: found.title, feed: found.feed, image: found.image };
  if (found.kind === "shows") return found.shows;
  const shows = await fromPodcast(found.show);
  const same = Array.isArray(shows) ? shows.find((s) => plain(s.title) === plain(found.show)) : null;
  return same ? { kind: "podcast", title: same.title, feed: same.feed, image: same.image } : shows;
}

/** Feeds that a web page announces in its header. */
export function announced(html: string, page: string): string[] {
  return [...html.matchAll(/<link\b[^>]*>/gi)].map(([tag]) => tag)
    .filter((tag) => /type=["']?application\/(rss|atom)\+xml/i.test(tag))
    .map((tag) => /href=["']?([^"'\s>]+)/i.exec(tag)?.[1]?.replace(/&amp;/g, "&"))
    .filter((href): href is string => Boolean(href) && URL.canParse(href!, page))
    .map((href) => new URL(href, page).href);
}

/** Turns whatever he pastes into a source. A name can match several podcasts, and then he chooses. */
export async function findSource(query: string): Promise<Source | Show[]> {
  if (!/^https?:\/\//i.test(query)) return fromPodcast(query);
  if (!URL.canParse(query)) throw new ImportError("bad-link");
  const { hostname } = new URL(query);
  if (isYoutube(query)) {
    return fromYoutube(query).catch((e) => {
      throw e instanceof ImportError && e.message === "unreachable" ? new ImportError("yt-blocked") : e;
    });
  }
  if (/(^|\.)(podcasts\.apple|spotify)\.com$/.test(hostname)) return fromPodcast(query);

  const page = await getText(query, XML, 30_000_000);
  const tries: [string, () => Promise<Feed>][] = [[query, async () => parseFeed(page.text)], ...announced(page.text.slice(0, 400_000), page.url).slice(0, 4).map((u): [string, () => Promise<Feed>] => [u, () => readFeed(u)])];
  for (const [url, read] of tries) {
    const feed = await read().catch(() => null);
    if (!feed?.entries.length) continue;
    const podcast = isPodcast(feed);
    return { kind: podcast ? "podcast" : "news", title: (podcast ? feed.title : siteName(feed.title)) || hostname.replace(/^www\./, ""), feed: url, image: podcast ? feed.image : null };
  }
  throw new ImportError("not-a-source");
}

export const MAX_SOURCES = 20;

/** Adds a source, or returns the podcasts to choose from. */
export async function follow(query: string): Promise<Show[] | null> {
  const found = await findSource(query);
  if (Array.isArray(found)) return found;
  const now = settings().sources;
  if (now.some((s) => s.feed === found.feed)) return null;
  if (now.length >= MAX_SOURCES) throw new ImportError("too-many-sources");
  saveSettings({ sources: [...now, found] });
  return null;
}
export const unfollow = (feed: string) => saveSettings({ sources: settings().sources.filter((s) => s.feed !== feed) });

const cache = new Map<string, { at: number; items: Suggestion[] }>();

async function latest(source: Source): Promise<Suggestion[]> {
  const hit = cache.get(source.feed);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.items;
  const feed = await readFeed(source.feed);
  let entries = feed.entries.filter((e) => e.title && (e.audio || e.link) && !(source.kind === "news" && e.live));
  // Shorts are over before there is anything to talk about.
  if (source.kind === "youtube" && entries.some((e) => !/\/shorts\//.test(e.link))) entries = entries.filter((e) => !/\/shorts\//.test(e.link));
  const items = entries.slice(0, 60)
    .map((e): Suggestion => ({ title: e.title, url: e.link.replace(/\.rss\.xml$/, "/"), audio: source.kind === "podcast" && e.audio ? e.audio : null, duration: e.duration, summary: e.summary, date: e.date, image: e.image }))
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "")).slice(0, 20);
  cache.set(source.feed, { at: Date.now(), items });
  return items;
}

/** What is new at one source. Each is asked for on its own, so a slow one does not hold up the others. */
export async function news(feed: string): Promise<SourceNews | null> {
  let source = settings().sources.find((s) => s.feed === feed);
  if (!source) return null;
  try {
    if (!source.title) {
      const found = await findSource(feed);
      if (Array.isArray(found)) throw new ImportError("not-a-source");
      source = found;
      saveSettings({ sources: settings().sources.map((s) => (s.feed === feed && !s.title ? found : s)) });
    }
    return { source, items: await latest(source), error: null };
  } catch (e) {
    const code = e instanceof ImportError ? e.message : "unreachable";
    const title = source.title || new URL(feed).hostname.replace(/^www\./, "");
    return { source: { ...source, title }, items: cache.get(source.feed)?.items ?? [], error: source.kind === "youtube" && code === "unreachable" ? "yt-blocked" : code };
  }
}
