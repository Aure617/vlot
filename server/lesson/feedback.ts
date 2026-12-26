import { z } from "zod";
import { addCard, addSessionCost, askable, countWords, getResource, getSession, markUsed, settings, startCard, updateSession } from "../db.ts";
import { askJson, textModel, TextUnavailable, type Ask } from "../text/llm.ts";
import { BELGIAN_DUTCH, NATIVE } from "./belgian.ts";
import { fixes, lines, rank, type Fix, type Line } from "./correct.ts";
import { locate, normalise, stem, tokens, usesTerm } from "./match.ts";
import type { Feedback, Mistake, NativeLang } from "../../shared/types.ts";

const KINDS = ["word-order", "verb", "article", "preposition", "vocabulary", "pronoun", "other"] as const;

const Corrected = z.object({ sentences: z.array(z.object({ n: z.number(), corrected: z.string() })) });

const correctPrompt = `Je bent een leraar Nederlands in Vlaanderen. Je krijgt genummerde zinnen die iemand heeft gesproken en die door spraakherkenning zijn uitgeschreven. Schrijf elke zin over.
- Is de zin grammaticaal juist, of gewoon spreektaal in België? Schrijf hem dan PRECIES over, zonder iets te veranderen.
- Staat er een echte fout in (woordvolgorde, de/het, hebben/zijn, werkwoordsvorm, voorzetsel, verkeerd woord)? Verander dan alleen de foute woorden en laat de rest staan.
- Maak zinnen nooit mooier. Laat aarzelingen, herhalingen, leestekens en vreemde namen gewoon staan.
Let op: na een tijdsbepaling vooraan komt eerst het werkwoord ("Gisteren heb ik…"). In een bijzin met dat, omdat, als of die staat het werkwoord achteraan ("… dat het goed is").
Dit is juist in België: "ik ben akkoord", "ik zou graag hebben dat", "ik ga dat doen", "goesting hebben", "op het werk", "gans de dag", "ge/gij", "noemen" voor "heten".`;

const Review = z.object({
  why: z.array(z.object({ n: z.number(), real: z.boolean(), kind: z.enum(KINDS), why: z.string() })),
  upgrades: z.array(z.object({ said: z.string(), better: z.string(), why: z.string() })),
  covered: z.array(z.number()),
  praise: z.string(),
  focus: z.string(),
});
const SmallReview = Review.pick({ why: true, praise: true, focus: true });

const tomorrow = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(4, 0, 0, 0);
  return d.toISOString();
};

/** Without a strong model, a point counts as told when enough of its own words were said. */
export function mentioned(point: string, spoken: string): boolean {
  const said = new Set(tokens(spoken).map(stem));
  const own = [...new Set(tokens(point).filter((w) => w.length > 4).map(stem))];
  const hits = own.filter((w) => said.has(w)).length;
  return hits >= 2 && hits / own.length >= 0.4;
}

/** Praise that quotes something he never said would cost the trust in everything else, so it is left out. */
export function honest(praise: string, spoken: string): string {
  const said = ` ${normalise(spoken)} `;
  const quotes = [...praise.matchAll(/[«“"„]\s*(.+?)\s*[»”"]|(?<!\p{L})['‘](.+?)['’](?!\p{L})/gu)].map((m) => normalise((m[1] ?? m[2] ?? "").replace(/\.\.\.|…/g, " ")));
  return quotes.every((q) => said.includes(` ${q} `)) ? praise.trim() : "";
}

async function correct(said: Line[], small: boolean, native: NativeLang): Promise<{ list: Fix[]; cost: number }> {
  // Short lists keep a small model from skipping lines, and let a cloud model work on several at once.
  const size = small ? 15 : 40;
  const groups = Array.from({ length: Math.ceil(said.length / size) }, (_, i) => said.slice(i * size, (i + 1) * size));
  const ask = async (group: Line[]) => {
    const text = group.map((l, i) => `${i + 1}. ${l.text}`).join("\n");
    const { data, cost } = await askJson(Corrected, { what: "feedback", maxTokens: 400 + Math.ceil(text.length / 1.5), temperature: 0, system: correctPrompt, messages: [{ role: "user", content: text }] });
    return { list: fixes(group, data.sentences, native), cost };
  };
  const done = [];
  if (small) for (const g of groups) done.push(await ask(g));
  else done.push(...(await Promise.all(groups.map(ask))));
  return { list: done.flatMap((d) => d.list), cost: done.reduce((n, d) => n + d.cost, 0) };
}

/** Which of these sentences are good Dutch? A small model makes mistakes in its own examples, but mostly spots them on a second reading. */
export async function flawless(sentences: string[]): Promise<boolean[]> {
  const text = sentences.map((s, i) => `${i + 1}. ${s}`).join("\n");
  const { data } = await askJson(Corrected, { what: "examples", maxTokens: 300 + text.length, temperature: 0, system: correctPrompt, messages: [{ role: "user", content: text }] });
  return sentences.map((s, i) => {
    const again = data.sentences.find((x) => x.n === i + 1)?.corrected;
    return again !== undefined && normalise(again) === normalise(s);
  });
}

export async function analyse(sessionId: number) {
  const session = getSession(sessionId);
  if (!session) return;
  const yours = session.turns.filter((t) => t.who === "you" && t.text.trim());
  const yourWords = yours.reduce((n, t) => n + countWords(t.text), 0);
  if (yourWords < 5) {
    updateSession(sessionId, { status: "empty", yourWords });
    return;
  }
  updateSession(sessionId, { status: "analysing", yourWords, error: null });

  const s = settings();
  const native = NATIVE[s.native];
  const resource = session.resourceId ? getResource(session.resourceId) : null;
  const points = resource?.prepared?.keyPoints ?? [];
  const spoken = yours.map((t) => t.text).join(" \n ");
  const words = (resource?.cards ?? []).filter(askable);

  try {
    const model = await textModel();
    if (!model) throw new TextUnavailable();
    const small = model.provider === "ollama";
    const found = await correct(lines(session.turns, small ? 45 : 160), small, s.native);
    const list = found.list.slice(0, 14);

    const ask: Ask = {
      what: "feedback",
      maxTokens: small ? 900 : 3000,
      system: `You are an experienced teacher of Dutch in Belgium. A ${native} speaker (around ${s.level}) is relearning Dutch and just had a spoken conversation, written down by speech recognition.
${BELGIAN_DUTCH}

why: one entry for each numbered correction.
  real: false if the first version was already correct spoken Dutch in Belgium, if the correction only changes style, or if a strange word was probably misheard. Otherwise true.
  why: one short sentence in ${native} with the rule behind the correction. Dutch has no masculine and feminine articles, only "de" words and "het" words.
${small ? "" : `upgrades: at most 3 places where he was correct but a Fleming would say it more naturally. said: exact words of the learner. better: the natural version. why: short, in ${native}. Never repeat one of the corrections.
covered: ${points.length ? "the numbers of the key points he told or clearly mentioned himself." : "an empty list."}
`}praise: one specific, honest sentence in ${native} about something he did well, quoting a word or structure he used correctly.
focus: one sentence in ${native} saying what to work on next time.`,
      messages: [{
        role: "user",
        content: [
          points.length && !small ? `Key points of the material:\n${points.map((p, i) => `${i + 1}. ${p}`).join("\n")}` : "",
          `Corrections:\n${list.map((f, i) => `${i + 1}. "${f.said}" → "${f.better}"`).join("\n") || "none"}`,
          small ? `What he said:\n${spoken.slice(0, 5000)}` : `Conversation (P is the partner, L is the learner):\n${session.turns.map((t) => `${t.who === "you" ? "L" : "P"}: ${t.text}`).join("\n")}`,
        ].filter(Boolean).join("\n\n"),
      }],
    };
    const { data, cost }: { data: z.infer<typeof SmallReview> & Partial<z.infer<typeof Review>>; cost: number } = small ? await askJson(SmallReview, ask) : await askJson(Review, ask);

    const mistakes: Mistake[] = rank(list.flatMap((f, i) => {
      const opinion = data.why.find((w) => w.n === i + 1);
      // The second look can withdraw a correction. A small model is not reliable enough to overrule a rule the app recognised.
      if (opinion?.real === false && (small ? !f.kind : f.kind !== "word-order")) return [];
      return [{ said: f.said, better: f.better, why: f.why || opinion?.why.trim() || "", kind: f.kind ?? opinion?.kind ?? "other", turnId: f.turnId }];
    })).slice(0, 8);

    const wordsUsed = words.filter((w) => usesTerm(w.back, spoken));
    for (const w of words) {
      const used = wordsUsed.includes(w);
      if (used) markUsed(w.id);
      startCard(w.id, tomorrow(used ? 3 : 1));
    }
    // The three that matter most go straight into the review pile. The rest is his choice.
    for (const m of mistakes.slice(0, 3)) {
      m.cardId = addCard({ kind: "mistake", front: m.said, back: m.better, note: m.why, resourceId: session.resourceId, sessionId, due: tomorrow(1) });
    }
    const covered = data.covered ? new Set(data.covered.map((n) => points[n - 1])) : new Set(points.filter((p) => mentioned(p, spoken)));
    const corrected = new Set(list.map((f) => normalise(f.said)));
    const feedback: Feedback = {
      praise: honest(data.praise, spoken), focus: data.focus.trim(), mistakes,
      upgrades: (data.upgrades ?? []).filter((u) => locate(u.said, yours) && normalise(u.said) !== normalise(u.better) && !corrected.has(normalise(u.said))).slice(0, 3),
      covered: points.filter((p) => covered.has(p)), missed: points.filter((p) => !covered.has(p)),
      wordsUsed: wordsUsed.map((w) => w.back), wordsMissed: words.filter((w) => !wordsUsed.includes(w)).map((w) => w.back),
    };
    addSessionCost(sessionId, found.cost + cost);
    updateSession(sessionId, { status: "done", feedback });
  } catch (e) {
    updateSession(sessionId, { status: "error", error: e instanceof Error ? e.message : String(e) });
  }
}
