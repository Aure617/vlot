import { existsSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import path from "node:path";
import { config } from "./config.ts";
import { dictionaryForm, grammarOf } from "./lesson/grammar.ts";
import { MAX_SPOKEN_WORDS, type Card, type CardKind, type CardSource, type Feedback, type Mode, type EngineId, type Prepared, type Resource, type ResourceKind, type ResourceSummary, type Segment, type Session, type SessionSummary, type Settings, type Source, type Turn, type WordKind } from "../shared/types.ts";

export const db = new DatabaseSync(path.join(config.dataDir, "vlot.db"));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 4000;
CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS resources (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, source TEXT NOT NULL DEFAULT '', url TEXT,
  text TEXT NOT NULL DEFAULT '', segments TEXT, youtube_id TEXT, media TEXT, media_type TEXT, duration REAL,
  status TEXT NOT NULL, error TEXT, progress REAL NOT NULL DEFAULT 0, prepared TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cards (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, front TEXT NOT NULL, back TEXT NOT NULL,
  example TEXT NOT NULL DEFAULT '', example_translation TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
  resource_id INTEGER REFERENCES resources(id) ON DELETE SET NULL,
  session_id INTEGER, due TEXT, interval REAL NOT NULL DEFAULT 0, ease REAL NOT NULL DEFAULT 2.5,
  reps INTEGER NOT NULL DEFAULT 0, lapses INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS cards_due ON cards(due);
CREATE UNIQUE INDEX IF NOT EXISTS cards_unique ON cards(kind, back COLLATE NOCASE, front COLLATE NOCASE);
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY, resource_id INTEGER REFERENCES resources(id) ON DELETE SET NULL, resource_title TEXT NOT NULL,
  mode TEXT NOT NULL, engine TEXT NOT NULL, started_at TEXT NOT NULL, status TEXT NOT NULL, error TEXT,
  your_seconds REAL NOT NULL DEFAULT 0, partner_seconds REAL NOT NULL DEFAULT 0, your_words INTEGER NOT NULL DEFAULT 0,
  billed_seconds REAL NOT NULL DEFAULT 0, cost REAL NOT NULL DEFAULT 0, turns TEXT NOT NULL DEFAULT '[]', feedback TEXT, recording TEXT
);
CREATE TABLE IF NOT EXISTS reviews (id INTEGER PRIMARY KEY, card_id INTEGER, grade TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS spending (id INTEGER PRIMARY KEY, at TEXT NOT NULL, what TEXT NOT NULL, usd REAL NOT NULL);
`);
/* Version 2: words know what they are, who saved them, and every text they come from. */
if ((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version < 2) {
  // Someone who already has lessons keeps an untouched copy of them.
  const copy = path.join(config.dataDir, "vlot-before-upgrade.db");
  if (!existsSync(copy) && db.prepare("SELECT 1 FROM resources UNION SELECT 1 FROM cards").get()) db.prepare("VACUUM INTO ?").run(copy);
  db.exec(`
  BEGIN;
  ALTER TABLE cards ADD COLUMN word_kind TEXT NOT NULL DEFAULT '';
  ALTER TABLE cards ADD COLUMN article TEXT NOT NULL DEFAULT '';
  ALTER TABLE cards ADD COLUMN saved INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE card_sources (
    card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE, resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
    quote TEXT NOT NULL DEFAULT '', sentence TEXT NOT NULL DEFAULT '', suggested INTEGER NOT NULL DEFAULT 0, saved INTEGER NOT NULL DEFAULT 0, at TEXT NOT NULL,
    PRIMARY KEY (card_id, resource_id)
  );
  CREATE INDEX card_sources_resource ON card_sources(resource_id);
  -- Until now a word was due the moment the learner saved it, and it was saved on its own. A lesson adds several at once, without a date.
  UPDATE cards SET saved = 1 WHERE kind = 'word' AND due IS NOT NULL AND (ABS(julianday(due) - julianday(created_at)) < 0.0007 OR NOT EXISTS (
    SELECT 1 FROM cards o WHERE o.id != cards.id AND o.kind = 'word' AND o.resource_id IS cards.resource_id AND ABS(julianday(o.created_at) - julianday(cards.created_at)) < 0.00003));
  INSERT INTO card_sources (card_id, resource_id, suggested, saved, at) SELECT id, resource_id, 1 - saved, saved, created_at FROM cards WHERE resource_id IS NOT NULL;
  PRAGMA user_version = 2;
  COMMIT;`);
}
// Anything still marked as running was cut off by a restart.
db.exec(`UPDATE resources SET status = 'error', error = 'interrupted' WHERE status IN ('importing', 'preparing');
         UPDATE sessions SET status = 'empty' WHERE status = 'talking' AND turns = '[]';
         UPDATE sessions SET status = 'error', error = 'interrupted' WHERE status IN ('talking', 'analysing');`);

type Row = Record<string, any>;
const all = (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).all(...args) as Row[];
const get = (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).get(...args) as Row | undefined;
const run = (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).run(...args);
export const now = () => new Date().toISOString();

/** Day in the learner's own timezone: a session at 23:30 belongs to that evening. */
export function dayOf(iso: string | Date): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/* ---- Settings ---- */

export const DEFAULT_SOURCES: Source[] = [
  { kind: "news", title: "VRT NWS", feed: "https://www.vrt.be/vrtnws/nl.rss.articles.xml", image: null },
  { kind: "news", title: "Bruzz", feed: "https://www.bruzz.be/rss.xml", image: null },
];

export const DEFAULTS: Settings = {
  onboarded: false, name: "", ui: "fr", native: "fr", level: "B1", engine: "auto", turnStyle: "tap", patience: 2,
  slowSpeech: false, captions: false, minutes: 10, geminiVoice: "", openaiVoice: "marin",
  textProvider: "auto", textModel: "", sources: DEFAULT_SOURCES,
};

export function settings(): Settings {
  const row = get("SELECT value FROM settings WHERE id = 1");
  const { feeds, ...saved } = (row ? JSON.parse(row.value) : {}) as Partial<Settings> & { feeds?: string[] };
  // Sources used to be bare addresses. Their name and kind are looked up the first time they are read.
  if (feeds && !saved.sources) saved.sources = feeds.map((feed) => DEFAULT_SOURCES.find((s) => s.feed === feed) ?? { kind: "news", title: "", feed, image: null });
  return { ...DEFAULTS, ...saved };
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const next = { ...settings(), ...patch };
  run("INSERT INTO settings (id, value) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value", JSON.stringify(next));
  return next;
}

/* ---- Resources ---- */

const RESOURCE = `SELECT r.*, (SELECT COUNT(*) FROM sessions s WHERE s.resource_id = r.id AND s.status = 'done') AS sessions,
  (SELECT COUNT(*) FROM card_sources l WHERE l.resource_id = r.id AND l.saved = 1) AS saves FROM resources r`;

const summaryOf = (r: Row): ResourceSummary => ({
  id: r.id, kind: r.kind, title: r.title, source: r.source, url: r.url, status: r.status, error: r.error, progress: r.progress,
  words: countWords(r.text), duration: r.duration, createdAt: r.created_at, sessions: r.sessions, saves: r.saves,
});

export const countWords = (text: string) => (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;

export const listResources = () => all(`${RESOURCE} ORDER BY r.created_at DESC, r.id DESC`).map(summaryOf);

export function getResource(id: number): Resource | null {
  const r = get(`${RESOURCE} WHERE r.id = ?`, id);
  if (!r) return null;
  return {
    ...summaryOf(r), text: r.text, segments: r.segments ? JSON.parse(r.segments) : null, youtubeId: r.youtube_id,
    hasMedia: Boolean(r.media), prepared: r.prepared ? JSON.parse(r.prepared) : null,
    cards: cardsOf(all("SELECT c.* FROM cards c JOIN card_sources l ON l.card_id = c.id WHERE l.resource_id = ? AND c.kind = 'word' ORDER BY l.saved DESC, l.at, c.id", id)),
  };
}

export const mediaOf = (id: number) => {
  const r = get("SELECT media, media_type FROM resources WHERE id = ?", id);
  return r?.media ? { file: r.media as string, type: (r.media_type as string) || "application/octet-stream" } : null;
};

export const findByUrl = (url: string) => (get("SELECT id FROM resources WHERE url = ? AND status != 'error' ORDER BY id DESC", url)?.id as number | undefined) ?? null;

export function addResource(r: { kind: ResourceKind; title: string; source?: string; url?: string | null; text?: string; youtubeId?: string | null; status: string }): number {
  return Number(run(
    "INSERT INTO resources (kind, title, source, url, text, youtube_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    r.kind, r.title, r.source ?? "", r.url ?? null, r.text ?? "", r.youtubeId ?? null, r.status, now(),
  ).lastInsertRowid);
}

const RESOURCE_FIELDS = { title: "title", source: "source", url: "url", text: "text", segments: "segments", media: "media", mediaType: "media_type", duration: "duration", status: "status", error: "error", progress: "progress", prepared: "prepared" } as const;

export function updateResource(id: number, patch: Partial<{ title: string; source: string; url: string; text: string; segments: Segment[]; media: string; mediaType: string; duration: number; status: string; error: string | null; progress: number; prepared: Prepared }>) {
  const keys = Object.keys(patch) as (keyof typeof RESOURCE_FIELDS)[];
  if (!keys.length) return;
  const values = keys.map((k) => {
    const v = patch[k] as unknown;
    return (v !== null && typeof v === "object" ? JSON.stringify(v) : v) as SQLInputValue;
  });
  run(`UPDATE resources SET ${keys.map((k) => `${RESOURCE_FIELDS[k]} = ?`).join(", ")} WHERE id = ?`, ...values, id);
}

export function deleteResource(id: number) {
  run("DELETE FROM resources WHERE id = ?", id);
  // Words the learner saved or is already studying stay. The others go when no text is left that suggested them.
  run("DELETE FROM cards WHERE kind = 'word' AND saved = 0 AND due IS NULL AND used = 0 AND NOT EXISTS (SELECT 1 FROM card_sources l WHERE l.card_id = cards.id)");
}

/* ---- Cards ---- */

/** Cards whose translation is being made right now. */
export const translating = new Set<number>();

function cardOf(c: Row, sources: CardSource[]): Card {
  const grammar = c.kind === "word" ? grammarOf({ back: c.back, front: c.front, wordKind: c.word_kind, article: c.article, sentence: sources[0]?.sentence }) : { article: null, verb: null };
  return {
    // Words saved by an earlier version can carry a wrong article, even in front of a verb.
    id: c.id, kind: c.kind, front: c.front, back: c.kind === "word" ? dictionaryForm(c.back, grammar.verb ? "verb" : c.word_kind, grammar.article) : c.back,
    example: c.example, exampleTranslation: c.example_translation, note: c.note,
    wordKind: c.word_kind, grammar, saved: Boolean(c.saved), pending: translating.has(c.id), sources, createdAt: c.created_at,
    resourceId: c.resource_id, due: c.due, interval: c.interval, reps: c.reps, lapses: c.lapses, used: c.used,
  };
}

function cardsOf(rows: Row[]): Card[] {
  const links = new Map<number, CardSource[]>();
  // One query for all of them: the word list can hold thousands.
  for (const l of all(`SELECT l.*, r.title, r.source, r.kind FROM card_sources l JOIN resources r ON r.id = l.resource_id
    WHERE l.card_id IN (SELECT value FROM json_each(?)) ORDER BY l.at`, JSON.stringify(rows.map((c) => c.id)))) {
    const list = links.get(l.card_id) ?? [];
    list.push({ id: l.resource_id, title: l.title, source: l.source, kind: l.kind, quote: l.quote, sentence: l.sentence, saved: Boolean(l.saved) });
    links.set(l.card_id, list);
  }
  return rows.map((c) => cardOf(c, links.get(c.id) ?? []));
}

export type NewCard = {
  kind: CardKind; front: string; back: string; example?: string; exampleTranslation?: string; note?: string; resourceId?: number | null; sessionId?: number | null; due?: string | null;
  wordKind?: WordKind; article?: string; quote?: string; sentence?: string; /** The learner saved it himself. */ saved?: boolean;
};

/** Adding a card that already exists keeps its study history and only notes the new text it was found in. */
export function addCard(c: NewCard): number {
  // The same word with another meaning is another card. "syndicat" and "le syndicat" are not, nor is a sentence still waiting for its translation.
  const meaning = (s: string) => s.toLowerCase().replace(/^(le |la |les |l['’]|un |une |the |an? |to |s['’]|se )/, "").trim();
  const same = all("SELECT id, front, EXISTS (SELECT 1 FROM card_sources l WHERE l.card_id = cards.id AND l.resource_id = ?) AS here FROM cards WHERE kind = ? AND back = ? COLLATE NOCASE", c.resourceId ?? 0, c.kind, c.back)
    .find((x) => meaning(x.front) === meaning(c.front) || (c.kind === "word" && (!x.front || !c.front || x.here)));
  const id = same ? (same.id as number) : Number(run(
    "INSERT INTO cards (kind, front, back, example, example_translation, note, resource_id, session_id, due, created_at, word_kind, article) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    c.kind, c.front, c.back, c.example ?? "", c.exampleTranslation ?? "", c.note ?? "", c.resourceId ?? null, c.sessionId ?? null, c.due ?? null, now(), c.wordKind ?? "", c.article ?? "",
  ).lastInsertRowid);
  if (same) {
    if (c.due) run("UPDATE cards SET due = MIN(COALESCE(due, ?), ?) WHERE id = ?", c.due, c.due, id);
    run("UPDATE cards SET front = CASE WHEN front = '' THEN ? ELSE front END, word_kind = CASE WHEN word_kind = '' THEN ? ELSE word_kind END, article = CASE WHEN article = '' THEN ? ELSE article END WHERE id = ?", c.front, c.wordKind ?? "", c.article ?? "", id);
  }
  if (c.saved) run("UPDATE cards SET saved = 1 WHERE id = ?", id);
  if (c.resourceId) {
    run(`INSERT INTO card_sources (card_id, resource_id, quote, sentence, suggested, saved, at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (card_id, resource_id) DO UPDATE SET saved = MAX(saved, excluded.saved), suggested = MAX(suggested, excluded.suggested),
      quote = CASE WHEN excluded.quote = '' THEN quote ELSE excluded.quote END, sentence = CASE WHEN excluded.sentence = '' THEN sentence ELSE excluded.sentence END,
      at = CASE WHEN excluded.saved > saved THEN excluded.at ELSE at END`,
    id, c.resourceId, c.quote ?? "", c.sentence ?? "", c.saved ? 0 : 1, c.saved ? 1 : 0, now());
  }
  return id;
}

/** Takes a word back out of one text. It stays when it was saved elsewhere, and a word of the lesson becomes a suggestion again. */
export function unsave(id: number, resourceId: number) {
  run("DELETE FROM card_sources WHERE card_id = ? AND resource_id = ? AND suggested = 0", id, resourceId);
  run("UPDATE card_sources SET saved = 0 WHERE card_id = ? AND resource_id = ?", id, resourceId);
  if (get("SELECT 1 FROM card_sources WHERE card_id = ? AND saved = 1", id)) return;
  if (!get("SELECT 1 FROM card_sources WHERE card_id = ?", id)) return void deleteCard(id);
  run("UPDATE cards SET saved = 0, due = CASE WHEN reps = 0 AND lapses = 0 THEN NULL ELSE due END WHERE id = ?", id);
}
export const setTranslation = (id: number, front: string, note = "") => run("UPDATE cards SET front = ?, note = CASE WHEN note = '' THEN ? ELSE note END WHERE id = ?", front, note, id);

/** Fair to ask aloud: translated, and short enough to say in one go. */
export const askable = (c: Card) => c.front !== "" && countWords(c.back) <= MAX_SPOKEN_WORDS;

export const getCard = (id: number) => {
  const c = get("SELECT * FROM cards WHERE id = ?", id);
  return c ? { ...cardsOf([c])[0]!, ease: c.ease as number } : null;
};
export const dueCards = (limit = 200) => cardsOf(all("SELECT * FROM cards WHERE due IS NOT NULL AND due <= ? AND front != '' ORDER BY kind = 'word', due LIMIT ?", now(), limit));
export const countDue = () => get("SELECT COUNT(*) AS n FROM cards WHERE due IS NOT NULL AND due <= ? AND front != ''", now())!.n as number;
export const allCards = () => cardsOf(all("SELECT * FROM cards ORDER BY created_at DESC, id DESC"));
export const deleteCard = (id: number) => run("DELETE FROM cards WHERE id = ?", id);
export const scheduleCard = (id: number, s: { due: string; interval: number; ease: number; reps: number; lapses: number }) =>
  run("UPDATE cards SET due = ?, interval = ?, ease = ?, reps = ?, lapses = ? WHERE id = ?", s.due, s.interval, s.ease, s.reps, s.lapses, id);
export const startCard = (id: number, due: string) => run("UPDATE cards SET due = COALESCE(due, ?) WHERE id = ?", due, id);
export const markUsed = (id: number) => run("UPDATE cards SET used = used + 1 WHERE id = ?", id);
export const addReview = (cardId: number, grade: string) => run("INSERT INTO reviews (card_id, grade, at) VALUES (?, ?, ?)", cardId, grade, now());

/** Older words and mistakes worth bringing back in the next conversation, most fragile first. */
export const fragileCards = (kind: CardKind, limit: number, notFrom: number | null) =>
  cardsOf(all("SELECT * FROM cards WHERE kind = ? AND due IS NOT NULL AND front != '' AND interval < 21 AND NOT EXISTS (SELECT 1 FROM card_sources l WHERE l.card_id = cards.id AND l.resource_id = ?) ORDER BY lapses DESC, due LIMIT ?", kind, notFrom ?? 0, limit));

/* ---- Sessions ---- */

const sessionSummary = (s: Row): SessionSummary => ({
  id: s.id, resourceId: s.resource_id, resourceTitle: s.resource_title, mode: s.mode, engine: s.engine, startedAt: s.started_at,
  status: s.status, yourSeconds: s.your_seconds, partnerSeconds: s.partner_seconds, yourWords: s.your_words, cost: s.cost,
});

export const listSessions = () => all("SELECT * FROM sessions WHERE status NOT IN ('empty', 'talking') ORDER BY started_at DESC").map(sessionSummary);

export function getSession(id: number): (Session & { recording: string | null }) | null {
  const s = get("SELECT * FROM sessions WHERE id = ?", id);
  if (!s) return null;
  return { ...sessionSummary(s), turns: JSON.parse(s.turns), feedback: s.feedback ? JSON.parse(s.feedback) : null, error: s.error, hasRecording: Boolean(s.recording), recording: s.recording };
}

export function addSession(s: { resourceId: number | null; title: string; mode: Mode; engine: EngineId }): number {
  return Number(run("INSERT INTO sessions (resource_id, resource_title, mode, engine, started_at, status) VALUES (?, ?, ?, ?, ?, 'talking')", s.resourceId, s.title, s.mode, s.engine, now()).lastInsertRowid);
}

const SESSION_FIELDS = { status: "status", error: "error", yourSeconds: "your_seconds", partnerSeconds: "partner_seconds", yourWords: "your_words", billedSeconds: "billed_seconds", cost: "cost", turns: "turns", feedback: "feedback", recording: "recording" } as const;

export function updateSession(id: number, patch: Partial<{ status: string; error: string | null; yourSeconds: number; partnerSeconds: number; yourWords: number; billedSeconds: number; cost: number; turns: Turn[]; feedback: Feedback; recording: string | null }>) {
  const keys = Object.keys(patch) as (keyof typeof SESSION_FIELDS)[];
  if (!keys.length) return;
  const values = keys.map((k) => {
    const v = patch[k] as unknown;
    return (v !== null && typeof v === "object" ? JSON.stringify(v) : v) as SQLInputValue;
  });
  run(`UPDATE sessions SET ${keys.map((k) => `${SESSION_FIELDS[k]} = ?`).join(", ")} WHERE id = ?`, ...values, id);
}

export const addSessionCost = (id: number, usd: number) => run("UPDATE sessions SET cost = cost + ? WHERE id = ?", usd, id);
export const oldRecordings = (before: string) => all("SELECT id, recording FROM sessions WHERE recording IS NOT NULL AND started_at < ?", before) as { id: number; recording: string }[];

const startOfToday = () => new Date(new Date().setHours(0, 0, 0, 0)).toISOString();
export const paidSecondsToday = () => get("SELECT COALESCE(SUM(billed_seconds), 0) AS s FROM sessions WHERE started_at >= ? AND engine != 'local'", startOfToday())!.s as number;

export const spend = (what: string, usd: number) => { if (usd > 0) run("INSERT INTO spending (at, what, usd) VALUES (?, ?, ?)", now(), what, usd); };

/* ---- Raw rows for the progress page ---- */

export const progressRows = () => ({
  sessions: all("SELECT id, started_at, your_seconds, partner_seconds, your_words, feedback FROM sessions WHERE status = 'done' ORDER BY started_at"),
  reviews: all("SELECT at, grade FROM reviews ORDER BY at"),
  cards: all("SELECT kind, interval, due FROM cards WHERE due IS NOT NULL"),
  cost: get("SELECT COALESCE(SUM(usd), 0) AS usd FROM spending")!.usd as number,
});
