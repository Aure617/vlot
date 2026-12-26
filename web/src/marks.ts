/** Keeps saved words and sentences marked in the text they come from. */
import type { Card, Segment } from "../../shared/types.ts";

/** Words are counted through the whole text, first to last. A mark covers the words from `from` up to and including `to`. */
export interface Mark { card: number; from: number; to: number }

export const split = (text: string) => text.split(/\s+/).filter(Boolean);
export const bare = (s: string) => s.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
const plain = (s: string) => bare(s).toLowerCase();

export function findMarks(words: string[], cards: Card[], resourceId: number): Mark[] {
  const text = words.map(plain);
  const places = new Map<string, number[]>();
  text.forEach((w, i) => w && (places.get(w) ?? places.set(w, []).get(w)!).push(i));
  const marks: Mark[] = [];
  for (const c of cards) {
    const quote = c.sources.find((s) => s.id === resourceId)?.quote || c.back.replace(/^(de|het|een|zich)\s+/i, "");
    const wanted = split(quote).map(plain).filter(Boolean);
    if (!wanted.length) continue;
    for (const from of places.get(wanted[0]!) ?? []) {
      // Punctuation standing on its own does not break a sentence.
      let at = from;
      let n = 0;
      for (; at < text.length && n < wanted.length; at++) if (text[at] === wanted[n]) n++; else if (text[at]) break;
      if (n === wanted.length) marks.push({ card: c.id, from, to: at - 1 });
    }
  }
  return marks.sort((a, b) => a.from - b.from || b.to - a.to);
}

/** Roughly when each word is spoken: exact for each breath, estimated inside it from the length of the words. */
export function timesOf(segments: Segment[]): number[] {
  const times: number[] = [];
  for (const s of segments) {
    const words = split(s.text);
    const cues = s.cues && s.cues.reduce((n, c) => n + c.words, 0) === words.length ? s.cues : [{ start: s.start, end: s.end, words: words.length }];
    let at = 0;
    for (const c of cues) {
      const part = words.slice(at, at + c.words);
      const total = part.reduce((n, w) => n + w.length + 1, 0) || 1;
      let done = 0;
      for (const w of part) {
        times.push(c.start + ((c.end - c.start) * done) / total);
        done += w.length + 1;
      }
      at += c.words;
    }
  }
  return times;
}

const ENDS = /[.!?…]["”'’»)]*$/;
/** What was said in the last seconds, widened to whole sentences when those begin or end nearby. */
export function lastWords(words: string[], times: number[], now: number, seconds: number, most: number): string {
  let to = times.findLastIndex((t) => t <= now);
  if (to < 0) return "";
  let from = times.findIndex((t) => t >= now - seconds);
  if (from < 0 || from > to) from = to;
  const near = 12;
  for (let i = from; i >= Math.max(0, from - near); i--) if (i === 0 || ENDS.test(words[i - 1]!)) { from = i; break; }
  for (let i = to; i < Math.min(words.length, to + near); i++) if (ENDS.test(words[i]!)) { to = i; break; }
  while (from < to && words.slice(from, to + 1).join(" ").length > most) from++;
  return words.slice(from, to + 1).join(" ");
}
