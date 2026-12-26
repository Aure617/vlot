import type { Segment } from "../../shared/types.ts";
import { Readability } from "@mozilla/readability";
import { JSDOM, VirtualConsole } from "jsdom";
import { getText, ImportError } from "./net.ts";
import { countWords } from "../db.ts";

export interface Article { title: string; source: string; text: string; url: string }

const BLOCKS = "p, h2, h3, h4, li, blockquote, pre";

/** Player buttons, bylines and "read also" links that news sites leave between paragraphs. */
const NOISE = /^(bekijk|lees ook|luister|artikel luisteren|meer info|deel|delen|gepubliceerd|bijgewerkt|laatste update|advertentie|foto|video|abonneer|ververs)\b/i;
const COOKIES = /^(hier staat ingevoegde content|\W*u heeft hiervoor geen toestemming)/i;
const isNoise = (t: string, tag: string) => {
  const heading = /^H\d$/.test(tag);
  const words = t.split(" ").length;
  if (COOKIES.test(t) || (NOISE.test(t) && words <= 12)) return true;
  if (heading) return false;
  if (/\d{1,2}[:u]\d{2}$/.test(t) && words <= 6) return true;
  return words <= 6 && !/[.!?…"”:]$/.test(t);
};

/** Pulls the readable text out of a web page. Page scripts never run. */
export function extract(html: string, url: string): Article {
  const dom = new JSDOM(html, { url, virtualConsole: new VirtualConsole() });
  const doc = dom.window.document;
  const site = doc.querySelector('meta[property="og:site_name"]')?.getAttribute("content")?.trim() || new URL(url).hostname.replace(/^www\./, "");
  const heading = doc.querySelector('meta[property="og:title"]')?.getAttribute("content")?.trim();
  const parsed = new Readability(doc, { charThreshold: 200 }).parse();
  if (!parsed?.content) throw new ImportError("no-text");
  const body = new JSDOM(parsed.content).window.document;
  // Some sites repeat the headline as the first paragraph.
  const seen = new Set<string>([(heading ?? "").replace(/\s+/g, " ")]);
  const parts: string[] = [];
  for (const el of body.querySelectorAll(BLOCKS)) {
    if (el.parentElement?.closest("p, li, blockquote")) continue;
    const t = (el.textContent ?? "").replace(/\s+/g, " ").trim();
    if (t.length < 2 || seen.has(t) || isNoise(t, el.tagName)) continue;
    seen.add(t);
    parts.push(t);
  }
  // A heading with nothing under it was a link to another story.
  while (parts.length && !/[.!?…"”]$/.test(parts.at(-1)!)) parts.pop();
  const text = (parts.length ? parts.join("\n\n") : (body.body.textContent ?? "").replace(/[ \t]+/g, " ")).trim();
  if (countWords(text) < 40) throw new ImportError("no-text");
  const title = (parsed.title || heading || site).replace(/\s+/g, " ").replace(/\s[|–-]\s[^|–-]{2,30}$/, "").trim();
  return { title, source: site, text, url };
}

export async function importArticle(link: string): Promise<Article> {
  const { text, url, type } = await getText(link);
  if (type.startsWith("text/plain")) return { title: new URL(url).pathname.split("/").pop() || url, source: new URL(url).hostname, text: text.trim(), url };
  return extract(text, url);
}

export const isYoutube = (link: string) => URL.canParse(link) && /^((www|m|music)\.)?(youtube\.com|youtu\.be)$|^(www\.)?youtube-nocookie\.com$/.test(new URL(link).hostname);

export function youtubeId(link: string): string | null {
  try {
    const u = new URL(link);
    if (!isYoutube(link)) return null;
    const host = u.hostname.replace(/^(www|m|music)\./, "");
    const id = host === "youtu.be" ? u.pathname.slice(1).split("/")[0] : (u.searchParams.get("v") ?? /^\/(?:shorts|embed|live|v)\/([\w-]+)/.exec(u.pathname)?.[1]);
    return id && /^[\w-]{6,20}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

const STAMP = /^\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\b(?:[.,]\d+)?\s*(?:-->.*)?/;
/** The lines of a pasted transcript with the moment each is spoken, or nothing when it shows no times. */
export function timedLines(raw: string): Segment[] {
  const out: Segment[] = [];
  for (const line of raw.replace(/\r/g, "").split("\n")) {
    const at = STAMP.exec(line);
    if (at) out.push({ start: Number(at[1] ?? 0) * 3600 + Number(at[2]) * 60 + Number(at[3]), end: 0, text: "" });
    const text = cleanTranscript(`0:00\n0:00 ${at ? line.slice(at[0].length) : line}`);
    const last = out.at(-1);
    if (last && text) last.text = `${last.text} ${text}`.trim();
  }
  const said = out.filter((s) => s.text);
  // Times that jump back belong to something else, such as an article with a programme in it.
  if (said.length < 3 || said.some((s, i) => i > 0 && s.start < said[i - 1]!.start)) return [];
  said.forEach((s, i) => (s.end = said[i + 1]?.start ?? s.start + 5));
  return said;
}

/** Cleans a transcript pasted from YouTube: drops the timestamps, joins the lines. Other pasted text keeps its paragraphs. */
export function cleanTranscript(raw: string): string {
  if ((raw.match(/^\s*(?:\d{1,2}:)?\d{1,2}:\d{2}\b/gm) ?? []).length < 2) return raw.replace(/\r/g, "").trim();
  const lines = raw.replace(/\r/g, "").split("\n")
    .map((l) => l.replace(/^\s*(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d+)?\s*(?:-->.*)?/, "").trim())
    .filter((l) => l && !/^\d+$/.test(l) && !/^(WEBVTT|Kind:|Language:)/.test(l) && !/^\d+ (seconden|minuten|secondes|minutes|seconds|uur)/i.test(l));
  return lines.join(" ").replace(/\s+/g, " ").replace(/([.!?]) (?=[A-ZÀ-Þ])/g, "$1\n").trim();
}
