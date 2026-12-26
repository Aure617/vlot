/** Finds a podcast from the links people really have (Apple Podcasts, Spotify, an RSS feed) or from its name, with Apple's public directory. */
import { config } from "../config.ts";
import { episodes } from "./feeds.ts";
import { getText, ImportError } from "./net.ts";
import type { Episode, PodcastFound } from "../../shared/types.ts";

interface AppleItem {
  wrapperType?: string; kind?: string; collectionId?: number; collectionName?: string; artistName?: string; feedUrl?: string;
  artworkUrl100?: string; trackId?: number; trackName?: string; episodeUrl?: string; releaseDate?: string; trackTimeMillis?: number; shortDescription?: string;
}

async function apple(what: "search" | "lookup", params: Record<string, string>): Promise<AppleItem[]> {
  const { text } = await getText(`${config.appleUrl}/${what}?${new URLSearchParams({ country: "BE", ...params })}`, "application/json");
  try {
    return (JSON.parse(text) as { results?: AppleItem[] }).results ?? [];
  } catch {
    throw new ImportError("unreachable");
  }
}
const searchShows = async (name: string) => (await apple("search", { media: "podcast", entity: "podcast", limit: "8", term: name })).filter((s) => s.feedUrl && s.collectionName);
const searchEpisodes = async (name: string) => (await apple("search", { media: "podcast", entity: "podcastEpisode", limit: "10", term: name })).filter((e) => e.episodeUrl && e.trackName);

const asShows = (list: AppleItem[]): PodcastFound => {
  if (!list.length) throw new ImportError("no-podcast");
  return { kind: "shows", shows: list.map((s) => ({ title: s.collectionName!, author: s.artistName ?? "", feed: s.feedUrl!, image: s.artworkUrl100 ?? null })) };
};
const asEpisode = (e: AppleItem): PodcastFound => {
  const episode: Episode = { title: e.trackName!, url: e.episodeUrl!, date: e.releaseDate ?? null, duration: e.trackTimeMillis ? String(Math.round(e.trackTimeMillis / 1000)) : "", summary: e.shortDescription ?? "" };
  return { kind: "episode", show: e.collectionName ?? "", episode };
};
const asFeed = async (feed: string): Promise<PodcastFound> => ({ kind: "show", feed, ...(await episodes(feed)) });

export const plain = (s = "") => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

async function fromApple(url: URL): Promise<PodcastFound> {
  const show = /\/id(\d+)/.exec(url.pathname)?.[1];
  if (!show) throw new ImportError("no-podcast");
  const country = /^\/([a-z]{2})\//.exec(url.pathname)?.[1] ?? "be";
  const wanted = Number(url.searchParams.get("i"));
  const found = await apple("lookup", { id: show, country, ...(wanted ? { entity: "podcastEpisode", limit: "200" } : {}) });
  const episode = wanted ? found.find((e) => e.trackId === wanted && e.episodeUrl) : undefined;
  if (episode) return asEpisode(episode);
  // Apple only lists the 200 newest episodes. For an older one, the list of episodes is the next best thing.
  const feed = found.find((s) => s.feedUrl)?.feedUrl;
  if (!feed) throw new ImportError("no-podcast");
  return asFeed(feed);
}

/** Spotify keeps its sound to itself, but most podcasts are published elsewhere too, under the same title. */
async function fromSpotify(url: URL): Promise<PodcastFound> {
  const kind = /\/(episode|show)\/\w+/.exec(url.pathname)?.[1];
  if (!kind) throw new ImportError("no-podcast");
  const { text } = await getText(`${config.spotifyUrl}/oembed?url=${encodeURIComponent(`https://open.spotify.com${url.pathname}`)}`, "application/json");
  const title = (JSON.parse(text) as { title?: string }).title?.trim();
  if (!title) throw new ImportError("spotify-only");
  const same = (name?: string) => plain(name) === plain(title);
  if (kind === "episode") {
    const episode = (await searchEpisodes(title)).find((e) => same(e.trackName));
    if (episode) return asEpisode(episode);
    throw new ImportError("spotify-only");
  }
  const shows = await searchShows(title);
  const show = shows.find((s) => same(s.collectionName));
  if (show) return asFeed(show.feedUrl!);
  // For some shows Spotify answers with the title of the newest episode.
  const feed = (await searchEpisodes(title)).find((e) => same(e.trackName))?.feedUrl;
  if (feed) return asFeed(feed);
  if (!shows.length) throw new ImportError("spotify-only");
  return asShows(shows);
}

export async function findPodcast(query: string): Promise<PodcastFound> {
  if (!/^https?:\/\//i.test(query)) return asShows(await searchShows(query));
  if (!URL.canParse(query)) throw new ImportError("bad-link");
  const url = new URL(query);
  if (/(^|\.)podcasts\.apple\.com$/.test(url.hostname)) return fromApple(url);
  if (/(^|\.)spotify\.com$/.test(url.hostname)) return fromSpotify(url);
  return asFeed(query);
}
