/** Text matching that tolerates Dutch inflection. Used to spot studied words in speech and to check spoken answers. */

const PARTICLES = ["terecht", "tegen", "terug", "samen", "voorbij", "achter", "binnen", "boven", "onder", "over", "door", "voort", "voor", "vast", "weer", "rond", "bij", "aan", "af", "in", "mee", "na", "neer", "om", "open", "op", "toe", "uit", "weg", "los"];
const SKIP = new Set(["de", "het", "een", "zich", "iets", "iemand", "te", "om", "van", "aan", "op", "in", "met", "voor", "tot", "bij", "naar", "over", "door", "uit", "en", "of", "je", "zijn", "hebben", "worden"]);

export const normalise = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();

export const tokens = (s: string) => normalise(s).split(" ").filter(Boolean);

/** Reduces a word to a rough stem: werven, werft and geworven all start from the same letters. */
export function stem(word: string): string {
  let w = word;
  if (w.length > 5 && w.startsWith("ge")) w = w.slice(2);
  if (w.length > 4) w = w.replace(/(eren|erde|erden|eert)$/, "er");
  if (w.length > 4) w = w.replace(/(tten|dden|ten|den|te|de)$/, (m) => (w.length - m.length >= 3 ? "" : m));
  if (w.length > 3) w = w.replace(/(heden)$/, "heid").replace(/(en|es|e|s|t|d)$/, "");
  return w.replace(/([aeou])\1/g, "$1").replace(/([bcdfghjklmnpqrstvwxz])\1/g, "$1").replace(/v$/, "f").replace(/z$/, "s").replace(/([^i])j$/, "$1i");
}

const alike = (a: string, b: string) => {
  if (a === b) return true;
  const short = Math.min(a.length, b.length);
  return short >= 4 && Math.abs(a.length - b.length) <= 2 && a.slice(0, short) === b.slice(0, short);
};

/** Strong verbs change their vowel (werven, wierf, geworven), so for verbs the consonants are enough. */
const skeleton = (w: string) => w.replace(/(?:ij|[aeiouy])+/g, "*");
const verbAlike = (a: string, b: string) =>
  alike(a, b) || (a[0] === b[0] && skeleton(a) === skeleton(b) && skeleton(a).replace(/\*/g, "").length >= 3);

export function usesTerm(term: string, text: string): boolean {
  const said = tokens(text);
  const stems = said.map(stem);
  const wanted = tokens(term.replace(/\(.*?\)/g, " ").split(/[/,;]/)[0] ?? "");
  const content = wanted.filter((w) => !SKIP.has(w));
  const list = content.length ? content : wanted;
  if (!list.length) return false;
  const noun = /^(de|het|een) /i.test(term.trim());
  return list.every((w) => {
    const same = !noun && w.endsWith("en") ? verbAlike : alike;
    if (said.includes(w) || stems.some((s) => same(s, stem(w)))) return true;
    const particle = PARTICLES.find((p) => w.startsWith(p) && w.length - p.length >= 4);
    if (!particle) return false;
    const root = stem(w.slice(particle.length));
    // "aanwerven": aangeworven, aan te werven, or split as "werft … aan".
    return said.some((s) => s.startsWith(particle) && same(stem(s.slice(particle.length)), root))
      || (said.includes(particle) && stems.some((s) => same(s, root)));
  });
}

/** How a dictionary form appears in a text ("de vakbond": "vakbonden"), or an empty string. `forms` are other ways the word can look. */
export function quoteOf(term: string, text: string, forms: string[] = []): string {
  const words = text.split(/\s+/).filter(Boolean);
  const plain = words.map(normalise);
  const wanted = tokens(term.replace(/\(.*?\)/g, " ").replace(/^(de|het|een|zich)\s+/i, ""));
  if (!wanted.length) return "";
  const at = plain.findIndex((_, i) => wanted.every((w, j) => plain[i + j] === w));
  const cut = (i: number, n: number) => words.slice(i, i + n).join(" ").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  if (at >= 0) return cut(at, wanted.length);
  if (wanted.length > 1) return "";
  const others = new Set(forms.flatMap(tokens).filter((f) => f.length > 2));
  const root = stem(wanted[0]!);
  const near = plain.findIndex((w) => others.has(w) || (w.length > 3 && (alike(stem(w), root) || stem(w) === wanted[0])));
  return near >= 0 ? cut(near, 1) : "";
}

/** Share of the expected words that were said, in order. 1 means everything was there. */
export function similarity(expected: string, said: string): number {
  const a = tokens(expected);
  const b = tokens(said);
  if (!a.length) return 0;
  const row = new Array<number>(b.length + 1).fill(0);
  for (const x of a) {
    let diagonal = 0;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j]!;
      row[j] = x === b[j - 1] ? diagonal + 1 : Math.max(row[j]!, row[j - 1]!);
      diagonal = above;
    }
  }
  const common = row[b.length]!;
  return (2 * common) / (a.length + b.length);
}

/** Spells a word roughly the way it sounds, because recognition writes "Anwerfen" for a perfectly good "aanwerven". */
export const sound = (word: string) =>
  normalise(word).replace(/ /g, "").replace(/ij|ei|y/g, "i").replace(/au|ou/g, "o").replace(/ch/g, "g").replace(/c|q/g, "k").replace(/x/g, "ks").replace(/ph/g, "f")
    .replace(/v/g, "f").replace(/z/g, "s").replace(/dt|d(?=$)/g, "t").replace(/(.)\1+/g, "$1");

/** 1 for the same letters, 0 for nothing in common. */
export function closeness(a: string, b: string): number {
  if (!a.length || !b.length) return 0;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return 1 - row[b.length]! / Math.max(a.length, b.length);
}

/** Same word, allowing for spelling. Short words and word endings carry the grammar, so those must be exact. */
const heardAs = (expected: string, heard: string) => {
  if (expected === heard) return true;
  const [a, b] = [sound(expected), sound(heard)];
  if (a === b) return expected.length > 3;
  return expected.length >= 6 && a.slice(-2) === b.slice(-2) && closeness(a, b) >= 0.8;
};
/** Rewrites what was heard with the expected spelling wherever the word is clearly the same. */
export const respell = (expected: string, heard: string) => {
  const wanted = tokens(expected);
  return tokens(heard).map((h) => wanted.find((w) => heardAs(w, h)) ?? h).join(" ");
};

const ARTICLE = /^(de|het|een) /;
/**
 * Decides whether a spoken answer is right.
 * `mistake` is what he said the first time: an answer that is closer to that than to the correction is still wrong.
 */
export function judge(expected: string, heard: string, mistake = ""): { ok: boolean; score: number } {
  const want = normalise(expected.replace(/\(.*?\)/g, " "));
  const got = normalise(heard);
  if (!want || !got) return { ok: false, score: 0 };
  if (!mistake && want.split(" ").length <= 3) {
    const article = ARTICLE.exec(want)?.[1];
    const said = ARTICLE.exec(got)?.[1];
    const score = closeness(sound(want.replace(ARTICLE, "")), sound(got.replace(ARTICLE, "")));
    // The article is half of the word: "vakbond" alone, or with the wrong one, is not enough.
    return { ok: score >= 0.82 && (!article || article === said), score };
  }
  const answer = respell(want, got);
  const score = similarity(want, answer);
  return { ok: score >= 0.8 && (!mistake || score > similarity(mistake, answer)), score };
}

/** Marks each expected word as heard or not, for display after a spoken answer. */
export function compare(expected: string, said: string): { word: string; ok: boolean }[] {
  const heard = tokens(respell(expected, said));
  let from = 0;
  return expected.split(/\s+/).filter(Boolean).map((word) => {
    const parts = tokens(word);
    if (!parts.length) return { word, ok: true };
    const at = heard.findIndex((h, i) => i >= from && i <= from + 3 && h === parts[0]);
    if (at < 0) return { word, ok: false };
    from = at + parts.length;
    return { word, ok: true };
  });
}

/** Finds which of the learner's sentences a quote comes from. Rejects quotes the model made up. */
export function locate(quote: string, turns: { id: string; text: string }[]): string | null {
  const q = tokens(quote);
  if (!q.length) return null;
  let best: { id: string; score: number } | null = null;
  for (const t of turns) {
    const words = tokens(t.text);
    let i = 0;
    let gap = 0;
    let hit = 0;
    for (const w of words) {
      if (i < q.length && w === q[i]) { hit++; i++; gap = 0; }
      else if (hit && ++gap > 3 && i < q.length - 1) { hit = 0; i = 0; gap = 0; if (w === q[0]) { hit = 1; i = 1; } }
    }
    const score = hit / q.length;
    if (!best || score > best.score) best = { id: t.id, score };
  }
  return best && best.score >= 0.8 ? best.id : null;
}
