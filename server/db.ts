import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import path from "node:path";
import { config } from "./config.ts";
import type { Card, CardKind, Feedback, Mode, EngineId, Prepared, Resource, ResourceKind, ResourceSummary, Segment, Session, SessionSummary, Settings, Turn } from "../shared/types.ts";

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

export const DEFAULT_FEEDS = ["https://www.vrt.be/vrtnws/nl.rss.articles.xml", "https://www.bruzz.be/rss.xml"];

export const DEFAULTS: Settings = {
  onboarded: false, name: "", ui: "fr", native: "fr", level: "B1", engine: "auto", turnStyle: "tap", patience: 2,
  slowSpeech: false, captions: false, minutes: 10, geminiVoice: "", openaiVoice: "marin",
  textProvider: "auto", textModel: "", feeds: DEFAULT_FEEDS,
};

export function settings(): Settings {
  const row = get("SELECT value FROM settings WHERE id = 1");
  return { ...DEFAULTS, ...(row ? JSON.parse(row.value) : {}) };
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const next = { ...settings(), ...patch };
  run("INSERT INTO settings (id, value) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value", JSON.stringify(next));
  return next;
}

/* ---- Resources ---- */

const RESOURCE = `SELECT r.*, (SELECT COUNT(*) FROM sessions s WHERE s.resource_id = r.id AND s.status = 'done') AS sessions FROM resources r`;

const summaryOf = (r: Row): ResourceSummary => ({
  id: r.id, kind: r.kind, title: r.title, source: r.source, url: r.url, status: r.status, error: r.error, progress: r.progress,
  words: countWords(r.text), duration: r.duration, createdAt: r.created_at, sessions: r.sessions,
});

export const countWords = (text: string) => (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;

export const listResources = () => all(`${RESOURCE} ORDER BY r.created_at DESC, r.id DESC`).map(summaryOf);

export function getResource(id: number): Resource | null {
  const r = get(`${RESOURCE} WHERE r.id = ?`, id);
  if (!r) return null;
  return {
    ...summaryOf(r), text: r.text, segments: r.segments ? JSON.parse(r.segments) : null, youtubeId: r.youtube_id,
    hasMedia: Boolean(r.media), prepared: r.prepared ? JSON.parse(r.prepared) : null,
    cards: all("SELECT * FROM cards WHERE resource_id = ? AND kind = 'word' ORDER BY id", id).map(cardOf),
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
  // Words the learner is already studying stay in the review pile. The others go with the resource.
  run("DELETE FROM cards WHERE resource_id = ? AND due IS NULL AND used = 0", id);
  run("DELETE FROM resources WHERE id = ?", id);
}

/* ---- Cards ---- */

const cardOf = (c: Row): Card => ({
  id: c.id, kind: c.kind, front: c.front, back: c.back, example: c.example, exampleTranslation: c.example_translation, note: c.note,
  resourceId: c.resource_id, due: c.due, interval: c.interval, reps: c.reps, lapses: c.lapses, used: c.used,
});

export type NewCard = { kind: CardKind; front: string; back: string; example?: string; exampleTranslation?: string; note?: string; resourceId?: number | null; sessionId?: number | null; due?: string | null };

/** Adding a card that already exists returns the existing one, with its study history intact. */
export function addCard(c: NewCard): number {
  const same = get("SELECT id FROM cards WHERE kind = ? AND back = ? COLLATE NOCASE AND front = ? COLLATE NOCASE", c.kind, c.back, c.front);
  if (same) {
    if (c.due) run("UPDATE cards SET due = MIN(COALESCE(due, ?), ?) WHERE id = ?", c.due, c.due, same.id);
    return same.id;
  }
  return Number(run(
    "INSERT INTO cards (kind, front, back, example, example_translation, note, resource_id, session_id, due, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    c.kind, c.front, c.back, c.example ?? "", c.exampleTranslation ?? "", c.note ?? "", c.resourceId ?? null, c.sessionId ?? null, c.due ?? null, now(),
  ).lastInsertRowid);
}

export const getCard = (id: number) => {
  const c = get("SELECT * FROM cards WHERE id = ?", id);
  return c ? { ...cardOf(c), ease: c.ease as number } : null;
};
export const dueCards = (limit = 200) => all("SELECT * FROM cards WHERE due IS NOT NULL AND due <= ? ORDER BY kind = 'word', due LIMIT ?", now(), limit).map(cardOf);
export const countDue = () => get("SELECT COUNT(*) AS n FROM cards WHERE due IS NOT NULL AND due <= ?", now())!.n as number;
export const allCards = () => all("SELECT * FROM cards WHERE due IS NOT NULL OR used > 0 ORDER BY created_at DESC, id DESC").map(cardOf);
export const deleteCard = (id: number) => run("DELETE FROM cards WHERE id = ?", id);
export const scheduleCard = (id: number, s: { due: string; interval: number; ease: number; reps: number; lapses: number }) =>
  run("UPDATE cards SET due = ?, interval = ?, ease = ?, reps = ?, lapses = ? WHERE id = ?", s.due, s.interval, s.ease, s.reps, s.lapses, id);
export const startCard = (id: number, due: string) => run("UPDATE cards SET due = COALESCE(due, ?) WHERE id = ?", due, id);
export const markUsed = (id: number) => run("UPDATE cards SET used = used + 1 WHERE id = ?", id);
export const addReview = (cardId: number, grade: string) => run("INSERT INTO reviews (card_id, grade, at) VALUES (?, ?, ?)", cardId, grade, now());

/** Older words and mistakes worth bringing back in the next conversation, most fragile first. */
export const fragileCards = (kind: CardKind, limit: number, notFrom: number | null) =>
  all("SELECT * FROM cards WHERE kind = ? AND due IS NOT NULL AND interval < 21 AND (? IS NULL OR resource_id IS NULL OR resource_id != ?) ORDER BY lapses DESC, due LIMIT ?", kind, notFrom, notFrom, limit).map(cardOf);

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
