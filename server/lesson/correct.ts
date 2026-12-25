/**
 * Finds mistakes by comparing what he said with a minimally corrected version.
 * Models, small ones above all, are good at rewriting a sentence and bad at judging and explaining it.
 * So the model rewrites, this file works out what changed, and explains the common rules itself.
 */
import { normalise, similarity, tokens } from "./match.ts";
import type { NativeLang, Turn } from "../../shared/types.ts";

export interface Line { turnId: string; text: string }
export interface Fix extends Line { said: string; better: string; kind: Kind | null; why: string }
export type Kind = "word-order" | "verb" | "article" | "preposition" | "vocabulary" | "pronoun" | "other";

const FILLER = /^(?:(?:euh+m?|uh+m?|eh+|hm+|ja|nee|dus|allez|amai|ah|oh|en|maar)[,.…\s]+)+/i;

/** One line per spoken sentence. Very short ones hold no grammar worth correcting. */
export function lines(turns: Turn[], limit: number): Line[] {
  const all = turns.filter((t) => t.who === "you").flatMap((t) =>
    t.text.split(/(?<=[.!?…])\s+/).map((text) => ({ turnId: t.id, text: text.trim() })).filter((l) => tokens(l.text).length >= 4));
  if (all.length <= limit) return all;
  // Too much to correct in reasonable time: keep the longest sentences, in the order he said them.
  const keep = new Set([...all].sort((a, b) => b.text.length - a.text.length).slice(0, limit));
  return all.filter((l) => keep.has(l));
}

/** The part of the sentence that changed, cut at the commas and at "maar", "want", "dus", so it is short enough to say aloud. */
export function clause(said: string, better: string): [string, string] {
  const parts = (s: string) => s.split(/(?<=,)\s+|(?<!,)\s+(?=(?:maar|want|dus)\s)/i);
  const [a, b] = [parts(said), parts(better)];
  let [from, to] = [0, 0];
  if (a.length === b.length && a.length > 1) {
    while (from < a.length - 1 && normalise(a[from]!) === normalise(b[from]!)) from++;
    while (to < a.length - 1 - from && normalise(a[a.length - 1 - to]!) === normalise(b[b.length - 1 - to]!)) to++;
  }
  const tidy = (list: string[]) => list.slice(from, list.length - to).join(" ").replace(FILLER, "").replace(/[\s,.;:]+$/, "").trim();
  const [x, y] = [tidy(a), tidy(b)];
  return tokens(x).length >= 3 ? [x, y] : [said.trim(), better.trim()];
}

const SUBJECT = new Set(["ik", "je", "jij", "u", "hij", "ze", "zij", "we", "wij", "jullie", "het", "men"]);
const HAVE = new Set(["heb", "hebt", "heeft", "hebben", "had", "hadden"]);
const BE = new Set(["ben", "bent", "is", "zijn", "was", "waren"]);
const LINKERS = new Set(["dat", "omdat", "als", "of", "die", "wanneer", "toen", "terwijl", "hoewel", "zodat", "voordat", "nadat", "wat", "waar", "waarom", "hoe"]);
const ARTICLES = new Set(["de", "het"]);
const POINTERS: Record<string, string> = { deze: "dit", dit: "deze", die: "dat", dat: "die" };
const PREPOSITIONS = new Set(["aan", "achter", "bij", "door", "in", "met", "na", "naar", "om", "onder", "op", "over", "sinds", "te", "tegen", "tot", "tussen", "uit", "van", "voor", "zonder"]);

/** Words that disappeared from and appeared in the sentence, ignoring order. */
function swapped(a: string[], b: string[]): [string[], string[]] {
  const rest = [...b];
  const gone = a.filter((w) => {
    const i = rest.indexOf(w);
    if (i >= 0) rest.splice(i, 1);
    return i < 0;
  });
  return [gone, rest];
}

/** Recognises the rules French and English speakers break most often. Returns null when it is not sure. */
export function rule(said: string, better: string, native: NativeLang): { kind: Kind; why: string } | null {
  const [a, b] = [tokens(said), tokens(better)];
  const [gone, come] = swapped(a, b);
  const fr = native === "fr";
  const aux = (v: string, w: string) => (HAVE.has(v) && BE.has(w)) || (BE.has(v) && HAVE.has(w));
  const why: string[] = [];
  let kind: Kind | null = null;

  // "gisteren ik heb" became "gisteren heb ik".
  const inverted = a.findIndex((w, i) => {
    const verb = a[i + 1];
    if (!SUBJECT.has(w) || !verb || i === 0) return false;
    const j = b.findIndex((x, k) => (x === verb || aux(verb, x)) && b[k + 1] === w);
    return j >= 0 && !a.some((x, k) => x === b[j] && a[k + 1] === w);
  });
  if (inverted > 0) {
    kind = "word-order";
    why.push(fr ? "Quand la phrase commence par autre chose que le sujet, le verbe passe avant le sujet." : "When a sentence starts with something other than the subject, the verb comes before the subject.");
  }
  // "dat het is goed" became "dat het goed is".
  const link = a.findIndex((w, i) => {
    if (!LINKERS.has(w)) return false;
    const [x, y] = [a.slice(i + 1), b.slice(b.indexOf(w) + 1)];
    if (!b.includes(w)) return false;
    return x.some((verb, k) => k > 0 && k < 5 && SUBJECT.has(x[k - 1]!) && y.includes(verb) && y.indexOf(verb) > k && !SUBJECT.has(verb));
  });
  if (link >= 0) {
    kind = "word-order";
    why.push(fr ? `Après « ${a[link]} », le verbe conjugué va à la fin.` : `After “${a[link]}”, the conjugated verb goes to the end.`);
  }
  if (gone.length === 1 && come.length === 1) {
    const [x, y] = [gone[0]!, come[0]!];
    if (aux(x, y)) {
      kind ??= "verb";
      why.push(fr ? `Ici, l'auxiliaire est « ${y} », pas « ${x} ».` : `The auxiliary here is “${y}”, not “${x}”.`);
    } else if ((ARTICLES.has(x) && ARTICLES.has(y)) || POINTERS[x] === y) {
      const noun = b[b.indexOf(y) + 1] ?? "";
      const article = y === "de" || y === "het" ? y : y === "dit" || y === "dat" ? "het" : "de";
      kind ??= "article";
      why.push(fr ? `« ${noun} » est un mot en « ${article} ».` : `“${noun}” is a “${article}” word.`);
    } else if (PREPOSITIONS.has(x) && PREPOSITIONS.has(y)) {
      kind ??= "preposition";
      why.push(fr ? `La préposition ici est « ${y} », pas « ${x} ».` : `The preposition here is “${y}”, not “${x}”.`);
    }
  }
  if (kind && why.length) return { kind, why: why.join(" ") };
  return null;
}

/** Pairs each corrected line with what was said, and drops rewrites that go too far or change nothing. */
export function fixes(said: Line[], corrected: { n: number; corrected: string }[], native: NativeLang): Fix[] {
  const out: Fix[] = [];
  const seen = new Set<string>();
  for (const { n, corrected: text } of corrected) {
    const line = said[n - 1];
    const whole = text.trim();
    if (!line || !whole || normalise(whole) === normalise(line.text)) continue;
    // Sharing few words means the model wrote its own sentence, or the recognition went wrong.
    if (similarity(line.text, whole) < 0.6) continue;
    const [x, y] = clause(line.text, whole);
    // Hesitations and repeated words that were tidied away are not mistakes.
    const plain = (s: string) => tokens(s).filter((w, i, all) => !/^(euh+m?|uh+m?|eh|ja|dus|nee)$/.test(w) && w !== all[i - 1]).join(" ");
    if (plain(x) === plain(y) || seen.has(normalise(x))) continue;
    seen.add(normalise(x));
    const known = rule(x, y, native);
    out.push({ ...line, said: x, better: y, kind: known?.kind ?? null, why: known?.why ?? "" });
  }
  return out;
}

const WEIGHT: Record<Kind, number> = { "word-order": 3, verb: 3, vocabulary: 2, preposition: 2, pronoun: 1, article: 1, other: 0 };
/** Habits first: a rule broken twice matters more than a slip. */
export function rank<T extends { kind: string }>(list: T[]): T[] {
  const count = new Map<string, number>();
  for (const m of list) count.set(m.kind, (count.get(m.kind) ?? 0) + 1);
  const score = (m: T) => (count.get(m.kind) ?? 0) * 2 + (WEIGHT[m.kind as Kind] ?? 0);
  return [...list].sort((a, b) => score(b) - score(a));
}
