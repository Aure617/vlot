import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanTranscript, timedLines, youtubeId } from "../server/import/article.ts";
import { articleByRule, articleInText, grammarOf, verbForms } from "../server/lesson/grammar.ts";
import { belongs, findQuote } from "../server/lesson/prepare.ts";
import { findMarks, lastWords, timesOf } from "../web/src/marks.ts";
import { captionsOf, readCaptions, whyNot } from "../server/import/youtube.ts";
import { paragraphs } from "../server/import/index.ts";
import { next } from "../server/lesson/srs.ts";
import { resample } from "../server/speech/audio.ts";
import { speakable, takeSentence } from "../server/voice/local.ts";
import { clean, loudness, padded, pieces, tidy } from "../server/speech/clean.ts";
import { speechSeconds } from "../server/voice/recording.ts";
import { weave } from "../server/voice/talk.ts";
import { tone } from "./mock.ts";

test("replies are cut into sentences the voice can start on", () => {
  assert.equal(takeSentence("Dag", true), null);
  assert.deepEqual(takeSentence("Dag! Hoe gaat het", true), ["Dag!", "Hoe gaat het"]);
  assert.equal(takeSentence("Dat is bv. een", false), null);
  assert.equal(takeSentence("Dat kost 3. ", false), null);
  assert.equal(takeSentence("Klaar.", false), null, "waits, because more may follow");
  assert.deepEqual(takeSentence("Ik begrijp dat het voor veel mensen moeilijk is, maar", true), ["Ik begrijp dat het voor veel mensen moeilijk is,", "maar"]);
  assert.equal(speakable("**Goed** zo 😀 (lacht)"), "Goed zo");
});

test("only speech is counted, not thinking time", () => {
  const quiet = (s: number) => Int16Array.from({ length: s * 16000 }, () => (Math.random() - 0.5) * 60);
  const join = (...p: Int16Array[]) => Int16Array.from(p.flatMap((x) => [...x]));
  assert.equal(speechSeconds(quiet(5)), 0);
  const s = speechSeconds(join(quiet(2), tone(2, 16000), quiet(6), tone(1, 16000), quiet(2)));
  assert.ok(s > 2.9 && s < 4, `${s}`);
  assert.ok(speechSeconds(tone(3, 16000)) > 2.8, "steady speech without a pause");
});

test("hands-free turns are rebuilt in the right order", () => {
  const live = [
    { id: "a", who: "partner" as const, text: "Dag!", at: 0 }, { id: "b", who: "you" as const, text: "net", at: 3 }, { id: "c", who: "partner" as const, text: "Echt?", at: 12 },
  ];
  const turns = weave([{ start: 2, end: 4, text: "Ik heb" }, { start: 6, end: 9, text: "gelezen." }, { start: 14, end: 15, text: "Ja." }], live);
  assert.deepEqual(turns.map((t) => `${t.who}:${t.text}`), ["partner:Dag!", "you:Ik heb gelezen.", "partner:Echt?", "you:Ja."]);
  assert.equal(turns[1]!.to, 9);
  assert.equal(weave([], live).length, 3, "without a second transcript the live one is kept");
});

test("cards come back later when known, soon when not", () => {
  let s = { interval: 0, ease: 2.5, reps: 0, lapses: 0 } as Parameters<typeof next>[0];
  const steps: number[] = [];
  for (let i = 0; i < 5; i++) {
    const n = next(s, "good");
    steps.push(n.interval);
    s = { ...s, ...n };
  }
  assert.deepEqual([...steps].sort((a, b) => a - b), steps);
  assert.ok(steps.at(-1)! >= 21, `${steps}`);
  assert.equal(next(s, "again").interval, 0);
});

test("links and pasted transcripts", () => {
  assert.equal(youtubeId("https://youtu.be/dQw4w9WgXcQ?t=3"), "dQw4w9WgXcQ");
  assert.equal(youtubeId("https://m.youtube.com/watch?app=desktop&v=dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(youtubeId("https://www.youtube.com/live/dQw4w9WgXcQ?feature=share"), "dQw4w9WgXcQ");
  assert.equal(youtubeId("https://www.youtube.com/playlist?list=PL1234567"), null);
  assert.equal(youtubeId("https://evil.example/watch?v=dQw4w9WgXcQ"), null);
  assert.equal(cleanTranscript("0:01\nHallo iedereen\n0:04\nwelkom terug").replace(/\s+/g, " "), "Hallo iedereen welkom terug");
  const article = "Een.\n\nTwee.\n\nDrie om 10:30 uur.\n\nVier.";
  assert.equal(cleanTranscript(article), article, "a pasted article keeps its paragraphs");
});

test("changing the sample rate keeps length and loudness", () => {
  const out = resample(tone(1, 24000), 24000, 16000);
  assert.ok(Math.abs(out.length - 16000) < 3);
  assert.ok(Math.max(...out) > 4500);
});

test("a transcript is grouped into readable paragraphs", () => {
  const breath = (start: number, text: string) => ({ start, end: start + 5, text });
  const list = paragraphs([breath(0, "Welkom."), breath(5, "Vandaag praten"), breath(10, "we over treinen."), breath(15, "Eerst dit."), breath(40, "Na de muziek.")]);
  assert.deepEqual(list.map((p) => [p.start, p.end, p.text]), [[0, 15, "Welkom. Vandaag praten we over treinen."], [15, 20, "Eerst dit."], [40, 45, "Na de muziek."]]);
});

test("recognition's habits are tidied away, his words are not", () => {
  assert.equal(tidy("***"), "");
  assert.equal(tidy("... ... ..."), "");
  assert.equal(tidy("Volgens mij de jagers zijn weg. Volgens mij"), "Volgens mij de jagers zijn weg.");
  assert.equal(tidy("Ja, dit is... ... een goede tekst."), "Ja, dit is… een goede tekst.");
  assert.equal(tidy("Ik weet het niet. Ik denk het wel."), "Ik weet het niet. Ik denk het wel.");
  assert.equal(tidy("Nee. Nee, dat klopt niet."), "Nee. Nee, dat klopt niet.");
});

test("a quiet voice under loud rumble comes out clear, and an empty room stays quiet", () => {
  const wave = (hz: number, size: number) => (i: number) => Math.sin((2 * Math.PI * hz * i) / 16000) * size;
  const rumble = wave(35, 8000);
  const voice = wave(400, 500);
  const level = (x: Float32Array) => loudness(x).sort((a, b) => a - b)[Math.floor(x.length / 640)]!;
  const both = clean(Int16Array.from({ length: 32000 }, (_, i) => rumble(i) + voice(i)));
  const alone = clean(Int16Array.from({ length: 32000 }, (_, i) => voice(i)));
  assert.ok(Math.abs(level(both) - level(alone)) < 0.02, "the rumble is gone");
  assert.ok(level(both) > 0.08, "the voice is loud enough");
  assert.ok(level(clean(Int16Array.from({ length: 32000 }, (_, i) => (i % 2 ? 4 : -4)))) < 0.01);
});

test("a long turn is cut in a pause and nothing is lost", () => {
  const x = new Float32Array(16000 * 70).fill(0.2);
  x.fill(0, 16000 * 22, 16000 * 23);
  x.fill(0, 16000 * 45, 16000 * 46);
  const cut = pieces(x);
  assert.equal(cut.reduce((n, p) => n + p.length, 0), x.length);
  assert.ok(cut.every((p) => p.length <= 16000 * 28));
  assert.ok(cut[0]!.length > 16000 * 22 && cut[0]!.length < 16000 * 23, "cut inside the pause");
  assert.equal(pieces(new Float32Array(16000)).length, 1);
  assert.equal(padded(new Float32Array(16000)).length, 16000 * 12);
});

test("captions: Flemish first, translations never", () => {
  const any = [{}];
  assert.deepEqual(captionsOf({ subtitles: { "nl-x1": any, nl: any, "nl-BE": any, en: any }, automatic_captions: { "nl-orig": any } }), { written: "nl-BE", automatic: "nl-orig", spoken: "nl" });
  assert.deepEqual(captionsOf({ subtitles: { live_chat: any }, automatic_captions: { "fr-orig": any, fr: any, nl: any } }), { written: null, automatic: null, spoken: "fr" });
  assert.deepEqual(captionsOf({ language: null }), { written: null, automatic: null, spoken: null });
});

test("captions: overlapping lines are cut and sounds are dropped", () => {
  const raw = JSON.stringify({ events: [{ tStartMs: 0, wsWinStyles: 1 }, { tStartMs: 500, dDurationMs: 5000, segs: [{ utf8: ">> dag " }, { utf8: "allemaal" }] }, { tStartMs: 900, segs: [{ utf8: "\n" }] }, { tStartMs: 2000, dDurationMs: 3000, segs: [{ utf8: "[Applaus] welkom" }] }, { tStartMs: 4000, dDurationMs: 100, segs: [{ utf8: "♪♪" }] }] });
  assert.deepEqual(readCaptions(raw), [{ start: 0.5, end: 2, text: "dag allemaal" }, { start: 2, end: 5, text: "welkom" }]);
});

test("a failed video gets the right explanation", () => {
  assert.equal(whyNot("ERROR: [youtube] x: Sign in to confirm you’re not a bot. Use --cookies"), "yt-busy");
  assert.equal(whyNot("ERROR: [youtube] x: Sign in to confirm your age. This video may be inappropriate"), "yt-closed");
  assert.equal(whyNot("ERROR: [youtube] x: This live event will begin in 3 hours."), "yt-live");
  assert.equal(whyNot("ERROR: Unable to download webpage: <urlopen error [Errno 8] nodename nor servname provided>"), "yt-blocked");
  assert.equal(whyNot("ERROR: [youtube] x: Video unavailable. This video is not available"), "yt-closed");
  assert.equal(whyNot("ERROR: Requested format is not available"), "yt-failed", "that is a problem of the tool, not of the video");
});

test("de or het comes from rules that are right, or not at all", () => {
  const words = {
    de: "vakbond regering belasting universiteit politie gemeente prijs vergadering afspraak bevolking werknemer rechtbank economie woning luchthaven brug ziekte school tentoonstelling krant uitzending verantwoordelijkheid oorlog temperatuur boom gezondheid ploeg verpleger brandweer uitputtingsslag koning vertraging",
    het: "verslag jaarverslag onderzoek probleem familiebedrijf ziekenhuis klimaatakkoord beleid minimumloon verkeer ongeval wetsvoorstel gesprek verkiezingsprogramma kind stadhuis museum kantoor stemrecht geld begrotingstekort drinkwater afval milieu dorp platteland station onderwijs meisje huisje percentage begin einde seizoen personeel toerisme parket regime",
  };
  for (const [article, list] of Object.entries(words)) for (const w of list.split(" ")) assert.ok([article, null].includes(articleByRule(w)), `${article} ${w}`);
  assert.equal(articleByRule("de minister van het onderwijs"), "de", "the first noun decides");
  assert.equal(articleInText("rapport", "Volgens het nieuwe rapport is dat zo."), "het");
  assert.equal(articleInText("huizen", "de huizen en het dak"), "de");
  assert.equal(grammarOf({ back: "de bedrijf", wordKind: "noun" }).article, "het", "a wrong article from the model is corrected");
  assert.equal(grammarOf({ back: "snel", front: "rapide", wordKind: "adjective" }).article, null);
});

test("verbs show whether they are regular, and their forms when they are not", () => {
  const forms = (v: string) => { const f = verbForms(v)!; return f.regular ? "regular" : `${f.past} | ${f.participle}`; };
  assert.equal(forms("werken"), "regular");
  assert.equal(forms("gaan"), "ging, gingen | is gegaan");
  assert.equal(forms("aankomen"), "kwam aan, kwamen aan | is aangekomen");
  assert.equal(forms("begrijpen"), "begreep, begrepen | begrepen");
  assert.equal(forms("onderzoeken"), "onderzocht, onderzochten | onderzocht");
  assert.equal(forms("deelnemen aan"), "nam deel, namen deel | deelgenomen");
  assert.equal(forms("een beslissing nemen"), "nam, namen | genomen");
  assert.equal(forms("zich vergissen"), "regular");
  assert.equal(forms("uitleggen"), "regular");
});

test("a dictionary form is found back in the text, and a wrong one is noticed", () => {
  assert.equal(findQuote("de vrijwilliger", "Zij bieden de vrijwilligers een maaltijd aan."), "vrijwilligers");
  assert.equal(findQuote("begrijpen", "Ik begreep het niet."), "begreep");
  assert.equal(findQuote("in het kader van", "Dat is in het kader van het plan."), "in het kader van");
  for (const [q, t] of [["werft", "aanwerven"], ["is", "zijn"], ["kinderen", "het kind"], ["steden", "de stad"], ["doet", "doen"], ["huizen", "het huis"]] as const) assert.ok(belongs(q, t), `${q}: ${t}`);
  for (const [q, t] of [["Dat", "doen"], ["voor", "het eten"], ["een", "de maaltijd"]] as const) assert.ok(!belongs(q, t), `${q}: ${t}`);
});

test("saved words and sentences are marked wherever they stand", () => {
  const card = (id: number, back: string, quote = "") => ({ id, back, sources: [{ id: 1, quote }] }) as any;
  const words = "Het bedrijf werft mensen aan. Een groot bedrijf , zegt men.".split(" ");
  assert.deepEqual(findMarks(words, [card(7, "het bedrijf", "bedrijf"), card(8, "x", "groot bedrijf, zegt"), card(9, "de koe", "koe")], 1), [{ card: 7, from: 1, to: 1 }, { card: 8, from: 6, to: 9 }, { card: 7, from: 7, to: 7 }]);
});

test("the last seconds heard become whole sentences", () => {
  const segments = paragraphs([{ start: 0, end: 4, text: "Dit is de eerste zin." }, { start: 4, end: 10, text: "Daarna volgt de tweede zin over treinen." }, { start: 10, end: 14, text: "En dan komt de derde." }]);
  const words = segments.flatMap((s) => s.text.split(" "));
  const times = timesOf(segments);
  assert.equal(times.length, words.length);
  assert.equal(times[5], 4, "each breath keeps its own time");
  assert.equal(lastWords(words, times, 9, 3, 500), "Daarna volgt de tweede zin over treinen.");
  assert.equal(lastWords(words, times, 12, 5, 500), "Daarna volgt de tweede zin over treinen. En dan komt de derde.");
  assert.ok(lastWords(words, times, 12, 12, 30).length <= 30);
  assert.equal(lastWords(words, [], 5, 5, 500), "");
  assert.deepEqual(timedLines("Een.\n\nOm 10:30 uur.\n\nDrie."), []);
  assert.deepEqual(timedLines("0:01\nHallo\n0:04 welkom\n1:02:03\ntot straks").map((s) => [s.start, s.end, s.text]), [[1, 4, "Hallo"], [4, 3723, "welkom"], [3723, 3728, "tot straks"]]);
});
