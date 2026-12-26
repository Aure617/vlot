import { createReadStream, existsSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getCookie, setCookie } from "hono/cookie";
import { secureHeaders } from "hono/secure-headers";
import { WebSocketServer } from "ws";
import { z } from "zod";
import { checkToken, COOKIE, needsPassword, sameSite, token, tryLogin } from "./auth.ts";
import { apiKey, config, KEY_NAMES, root, setApiKey, type KeyName } from "./config.ts";
import * as db from "./db.ts";
import { addTranscript, fromAudioLink, fromLink, fromText, listen, watch } from "./import/index.ts";
import { mediaType, saveStream } from "./import/media.ts";
import { ImportError } from "./import/net.ts";
import { findPodcast } from "./import/podcasts.ts";
import { follow, news, unfollow } from "./import/sources.ts";
import { analyse } from "./lesson/feedback.ts";
import { compare, judge } from "./lesson/match.ts";
import { examples, findQuote, lookup, prepare, translate, translateCard } from "./lesson/prepare.ts";
import { next } from "./lesson/srs.ts";
import { progress } from "./progress.ts";
import { pcmOf, wav } from "./speech/audio.ts";
import { speak, SpeechUnavailable, transcribeAnswer } from "./speech/index.ts";
import { localSpeechReady, warmUp } from "./speech/local.ts";
import { TextFailed, textModel, TextUnavailable } from "./text/llm.ts";
import { setupState, startSetup } from "./setup.ts";
import { ollamaModels, pickLocalModel } from "./text/ollama.ts";
import { engines } from "./voice/engine.ts";
import { geminiVoices, ProviderError } from "./voice/gemini.ts";
import { deleteOldRecordings, slice } from "./voice/recording.ts";
import { endAll, paidSecondsLeft, Talk } from "./voice/talk.ts";
import { MAX_PASSAGE, MAX_SAVED, MAX_SPOKEN_WORDS, type EngineId, type Status } from "../shared/types.ts";

const loopback = ["127.0.0.1", "::1", "localhost"].includes(config.host);
if (!loopback && !needsPassword()) {
  console.error("Refusing to start: the app would be open to anyone on the network. Set APP_PASSWORD first.");
  process.exit(1);
}

const app = new Hono();

app.use(secureHeaders({
  contentSecurityPolicy: {
    defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", "data:", "https:"],
    mediaSrc: ["'self'", "blob:"], connectSrc: ["'self'"], workerSrc: ["'self'", "blob:"], frameSrc: ["https://www.youtube-nocookie.com"],
    objectSrc: ["'none'"], baseUri: ["'self'"], frameAncestors: ["'none'"],
  },
  crossOriginEmbedderPolicy: false,
  referrerPolicy: "strict-origin-when-cross-origin",
  strictTransportSecurity: false,
}));

const onError = (e: Error, c: Context) => {
  if (e instanceof z.ZodError || e instanceof SyntaxError) return c.json({ error: "bad-request" }, 400);
  if (e instanceof ImportError) return c.json({ error: e.message }, 422);
  if (e instanceof SpeechUnavailable) return c.json({ error: "no-speech-service" }, 409);
  if (e instanceof TextUnavailable) return c.json({ error: "no-text-model" }, 409);
  if (e instanceof TextFailed || e instanceof ProviderError) return c.json({ error: "provider", detail: e.message }, 502);
  console.error(e);
  return c.json({ error: "server", detail: e.message }, 500);
};
app.onError(onError);

const api = new Hono();
api.onError(onError);

api.use(async (c, next) => {
  // Browsers say where a request comes from, even for an image tag on another website.
  if (!sameSite(c.req.header("host"), c.req.header("origin")) || c.req.header("sec-fetch-site") === "cross-site") return c.json({ error: "forbidden" }, 403);
  // A cross-site form cannot send this header, so it doubles as protection for file uploads.
  if (c.req.method !== "GET" && c.req.header("x-vlot") !== "1") return c.json({ error: "forbidden" }, 403);
  const open = c.req.path === "/api/login" || c.req.path === "/api/health";
  if (!open && !checkToken(getCookie(c, COOKIE))) return c.json({ error: "login" }, 401);
  c.header("cache-control", "no-store");
  await next();
});
const limit = (bytes: number) => bodyLimit({ maxSize: bytes, onError: (c) => c.json({ error: "too-big" }, 413) });
const idOf = (c: Context) => z.coerce.number().int().positive().parse(c.req.param("id"));
const missing = (c: Context) => c.json({ error: "not-found" }, 404);

api.get("/health", (c) => c.json({ ok: true }));

api.post("/login", limit(2000), async (c) => {
  const { password } = z.object({ password: z.string() }).parse(await c.req.json());
  const result = needsPassword() ? tryLogin(password) : "ok";
  if (result !== "ok") return c.json({ error: result === "wait" ? "login-wait" : "login-wrong" }, result === "wait" ? 429 : 401);
  const https = c.req.header("x-forwarded-proto") === "https" || new URL(c.req.url).protocol === "https:";
  setCookie(c, COOKIE, token(), { httpOnly: true, sameSite: "Lax", secure: https, path: "/", maxAge: 60 * 60 * 24 * 180 });
  return c.json({ ok: true });
});

async function status(): Promise<Status> {
  const settings = db.settings();
  const list = await engines();
  const ready = list.filter((e) => e.ready).map((e) => e.id);
  const left = paidSecondsLeft();
  const text = await textModel();
  const installed = await ollamaModels();
  return {
    needsLogin: needsPassword(), settings, engines: list,
    activeEngine: settings.engine !== "auto" && ready.includes(settings.engine) ? settings.engine : (ready[0] ?? null),
    text, keys: Object.fromEntries(KEY_NAMES.map((k) => [k, Boolean(apiKey(k))])) as Status["keys"],
    localSpeech: localSpeechReady(), ollamaRunning: installed !== null, localModel: pickLocalModel(installed ?? []), setup: setupState(),
    dueCards: db.countDue(), paidMinutesLeft: left === null ? null : Math.floor(left / 60),
  };
}
api.get("/status", async (c) => c.json(await status()));

const SettingsPatch = z.object({
  onboarded: z.boolean(), name: z.string().trim().max(40), ui: z.enum(["fr", "en", "nl"]), native: z.enum(["fr", "en"]),
  level: z.enum(["A2", "B1", "B2", "C1"]), engine: z.enum(["auto", "gemini-live", "gemini-duplex", "gpt-live", "local"]),
  turnStyle: z.enum(["tap", "auto"]), patience: z.number().min(0.6).max(5), slowSpeech: z.boolean(), captions: z.boolean(),
  minutes: z.number().int().min(3).max(30), geminiVoice: z.string().max(80), openaiVoice: z.string().max(80),
  textProvider: z.enum(["auto", "anthropic", "openrouter", "gemini", "openai", "ollama"]), textModel: z.string().trim().max(120),
  sources: z.array(z.object({ kind: z.enum(["news", "podcast", "youtube"]), title: z.string().max(200), feed: z.url({ protocol: /^https?$/ }), image: z.url({ protocol: /^https?$/ }).nullable() })).max(20),
}).partial();
api.put("/settings", limit(20_000), async (c) => {
  db.saveSettings(SettingsPatch.parse(await c.req.json()) as Partial<ReturnType<typeof db.settings>>);
  return c.json(await status());
});
api.put("/keys", limit(5000), async (c) => {
  const body = z.partialRecord(z.enum(KEY_NAMES), z.string().max(400).regex(/^[\x21-\x7e]*$/)).parse(await c.req.json());
  for (const [name, value] of Object.entries(body)) setApiKey(name as KeyName, value!);
  return c.json(await status());
});
api.post("/setup", limit(200), async (c) => {
  startSetup(z.object({ what: z.enum(["speech", "model"]) }).parse(await c.req.json()).what);
  return c.json(await status());
});
api.get("/voices", async (c) => c.json(apiKey("gemini") ? await geminiVoices() : []));

/* ---- Material ---- */

api.get("/news", async (c) => {
  const found = await news(z.string().max(2000).parse(c.req.query("feed")));
  return found ? c.json(found) : missing(c);
});
api.post("/sources", limit(5000), async (c) => {
  const shows = await follow(z.object({ query: z.string().trim().min(2).max(2000) }).parse(await c.req.json()).query);
  return c.json({ shows, status: await status() });
});
api.delete("/sources", limit(5000), async (c) => {
  unfollow(z.object({ feed: z.string().max(2000) }).parse(await c.req.json()).feed);
  return c.json(await status());
});
api.get("/resources", (c) => c.json(db.listResources()));
api.post("/resources", limit(3_000_000), async (c) => {
  const b = z.union([
    z.object({ url: z.string().trim().max(2000), title: z.string().max(300).optional(), source: z.string().max(200).optional() }),
    z.object({ text: z.string().max(400_000), title: z.string().max(300).default("") }),
    z.object({ audio: z.string().max(2000), title: z.string().max(300), source: z.string().max(200) }),
  ]).parse(await c.req.json());
  if ("url" in b) return c.json({ id: db.findByUrl(b.url) ?? (await fromLink(b.url, b.title, b.source)) });
  if ("audio" in b) return c.json({ id: db.findByUrl(b.audio) ?? fromAudioLink(b.audio, b.title, b.source) });
  return c.json({ id: fromText(b.title, b.text) });
});
api.post("/resources/upload", async (c) => {
  const name = path.basename(z.string().min(1).max(200).parse(c.req.query("name")));
  const type = mediaType(name);
  if (!type || !c.req.raw.body) return c.json({ error: "bad-audio" }, 422);
  const title = name.slice(0, -path.extname(name).length).replace(/[_-]+/g, " ").trim() || name;
  const id = db.addResource({ kind: "audio", title, status: "importing" });
  try {
    const file = await saveStream(c.req.raw.body as unknown as AsyncIterable<Uint8Array>, `${id}${path.extname(name).toLowerCase()}`);
    void listen(id, file, type);
  } catch (e) {
    db.deleteResource(id);
    throw e;
  }
  return c.json({ id });
});
api.get("/podcast", async (c) => c.json(await findPodcast(z.string().trim().min(2).max(2000).parse(c.req.query("q")))));
api.get("/resources/:id", (c) => {
  const r = db.getResource(idOf(c));
  return r ? c.json(r) : missing(c);
});
api.post("/resources/:id/transcript", limit(1_000_000), async (c) => {
  const id = idOf(c);
  if (!db.getResource(id)) return missing(c);
  addTranscript(id, z.object({ text: z.string() }).parse(await c.req.json()).text);
  return c.json({ id });
});
api.post("/resources/:id/retry", (c) => {
  const r = db.getResource(idOf(c));
  if (!r) return missing(c);
  if (r.youtubeId && !r.text) {
    void watch(r.id, r.youtubeId);
    return c.json({ id: r.id });
  }
  if (r.text) void prepare(r.id);
  else {
    const media = db.mediaOf(r.id);
    if (media) void listen(r.id, media.file, media.type);
    else return c.json({ error: "add-again" }, 409);
  }
  db.updateResource(r.id, { status: "preparing", error: null });
  return c.json({ id: r.id });
});
api.delete("/resources/:id", (c) => {
  const id = idOf(c);
  const media = db.mediaOf(id);
  if (media) rmSync(media.file, { force: true });
  db.deleteResource(id);
  return c.json({ ok: true });
});
api.get("/resources/:id/media", (c) => {
  const media = db.mediaOf(idOf(c));
  if (!media || !existsSync(media.file)) return missing(c);
  const size = statSync(media.file).size;
  const range = /^bytes=(\d*)-(\d*)$/.exec(c.req.header("range") ?? "");
  let from = 0;
  let to = size - 1;
  if (range && (range[1] || range[2])) {
    from = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    to = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (from > to) return c.body(null, 416, { "content-range": `bytes */${size}` });
  }
  return c.body(Readable.toWeb(createReadStream(media.file, { start: from, end: to })) as ReadableStream, range ? 206 : 200, {
    "content-type": media.type, "accept-ranges": "bytes", "content-length": String(to - from + 1),
    ...(range ? { "content-range": `bytes ${from}-${to}/${size}` } : {}),
  });
});

/* ---- Words ---- */

api.post("/lookup", limit(5000), async (c) => {
  const b = z.object({ query: z.string().trim().min(1).max(200), sentence: z.string().max(1000).default(""), direction: z.enum(["from-dutch", "to-dutch"]) }).parse(await c.req.json());
  return c.json(await lookup(b.query, b.sentence, b.direction));
});
api.post("/examples", limit(5000), async (c) => {
  const b = z.object({ term: z.string().trim().min(1).max(200), translation: z.string().trim().max(500).default("") }).parse(await c.req.json());
  return c.json(await examples(b.term, b.translation));
});
api.post("/translate", limit(10_000), async (c) => {
  const b = z.object({ text: z.string().trim().min(1).max(MAX_PASSAGE), context: z.string().max(2000).default("") }).parse(await c.req.json());
  return c.json(await translate(b.text, b.context));
});
api.get("/cards", (c) => c.json(c.req.query("due") ? db.dueCards() : db.allCards()));
/** Long sentences are kept to read again, not to be asked aloud. */
const dueNow = (text: string) => (db.countWords(text) <= MAX_SPOKEN_WORDS ? db.now() : null);
const Short = z.string().trim().max(500).default("");
api.post("/cards", limit(20_000), async (c) => {
  const b = z.object({
    kind: z.enum(["word", "mistake"]), front: z.string().trim().min(1).max(1000), back: z.string().trim().min(1).max(MAX_SAVED), example: Short, exampleTranslation: Short, note: Short,
    resourceId: z.number().nullable().default(null), wordKind: z.enum(["noun", "verb", "adjective", "adverb", "expression", "sentence", "other", ""]).default(""), article: z.enum(["de", "het", ""]).default(""),
    quote: Short, sentence: z.string().trim().max(2000).default(""),
  }).parse(await c.req.json());
  const from = b.resourceId ? db.getResource(b.resourceId) : null;
  const quote = b.quote || (from && b.kind === "word" ? findQuote(b.back, b.sentence) || findQuote(b.back, from.text) : "");
  const id = db.addCard({ ...b, resourceId: from?.id ?? null, quote, saved: b.kind === "word", due: dueNow(b.back) });
  return c.json(db.getCard(id));
});
/** Saves a word that the lesson suggested. */
api.post("/cards/:id/save", limit(500), async (c) => {
  const card = db.getCard(idOf(c));
  const { resourceId } = z.object({ resourceId: z.number().int() }).parse(await c.req.json());
  const from = db.getResource(resourceId);
  if (!card || !from) return missing(c);
  db.addCard({ kind: "word", front: card.front, back: card.back, resourceId, saved: true, due: db.now(), quote: findQuote(card.back, from.text) });
  return c.json({ id: card.id });
});
/** Keeps what was just said in a podcast or video. The translation follows by itself. */
api.post("/resources/:id/clip", limit(10_000), async (c) => {
  const r = db.getResource(idOf(c));
  if (!r) return missing(c);
  const text = z.object({ text: z.string().trim().min(1).max(MAX_SAVED) }).parse(await c.req.json()).text;
  const id = db.addCard({ kind: "word", wordKind: "sentence", front: "", back: text, quote: text, resourceId: r.id, saved: true, due: dueNow(text) });
  if (!db.getCard(id)!.front) void translateCard(id, text, "");
  return c.json(db.getCard(id));
});
api.post("/cards/:id/translate", (c) => {
  const card = db.getCard(idOf(c));
  if (!card) return missing(c);
  if (!card.front) void translateCard(card.id, card.back, "");
  return c.json({ id: card.id });
});
api.post("/cards/:id/review", limit(500), async (c) => {
  const card = db.getCard(idOf(c));
  if (!card) return missing(c);
  const { grade } = z.object({ grade: z.enum(["again", "hard", "good", "easy"]) }).parse(await c.req.json());
  const state = next(card, grade);
  db.scheduleCard(card.id, state);
  db.addReview(card.id, grade);
  return c.json({ due: state.due, interval: state.interval });
});
api.delete("/cards/:id", (c) => {
  // Inside a lesson only that lesson lets go of the word.
  const from = z.coerce.number().int().positive().optional().parse(c.req.query("from"));
  if (from) db.unsave(idOf(c), from);
  else db.deleteCard(idOf(c));
  return c.json({ ok: true });
});

/* ---- Speech for reading aloud and spoken exercises ---- */

api.get("/speak", async (c) => {
  const text = z.string().trim().min(1).max(MAX_PASSAGE).parse(c.req.query("text"));
  return c.body(new Uint8Array(wav(await speak(text, c.req.query("slow") === "1"), 24000)), 200, { "content-type": "audio/wav" });
});
api.post("/listen", limit(4_000_000), async (c) => {
  const expected = z.string().max(600).parse(c.req.query("expected") ?? "");
  const mistake = z.string().max(600).parse(c.req.query("mistake") ?? "");
  const text = await transcribeAnswer(pcmOf(new Uint8Array(await c.req.arrayBuffer())), (said) => judge(expected, said, mistake).ok);
  return c.json({ text, ...judge(expected, text, mistake), words: expected ? compare(expected, text) : [] });
});

/* ---- Conversations ---- */

api.get("/sessions", (c) => c.json(db.listSessions()));
api.post("/sessions", limit(500), async (c) => {
  const b = z.object({ resourceId: z.number().int().nullable(), mode: z.enum(["retell", "discuss", "debate", "chat"]) }).parse(await c.req.json());
  const { activeEngine } = await status();
  if (!activeEngine) return c.json({ error: "no-engine" }, 409);
  if (activeEngine !== "local" && (paidSecondsLeft() ?? Infinity) < 30) return c.json({ error: "budget" }, 409);
  const resource = b.resourceId ? db.getResource(b.resourceId) : null;
  if (b.resourceId && resource?.status !== "ready") return c.json({ error: "not-ready" }, 409);
  return c.json({ id: db.addSession({ resourceId: resource?.id ?? null, title: resource?.title ?? "", mode: resource ? b.mode : "chat", engine: activeEngine }) });
});
api.get("/sessions/:id", (c) => {
  const s = db.getSession(idOf(c));
  if (!s) return missing(c);
  const { recording: _private, ...rest } = s;
  return c.json(rest);
});
api.post("/sessions/:id/retry", (c) => {
  const s = db.getSession(idOf(c));
  if (!s) return missing(c);
  if (s.status !== "error") return c.json({ error: "bad-request" }, 409);
  db.updateSession(s.id, { status: "analysing", error: null });
  void analyse(s.id);
  return c.json({ ok: true });
});
api.get("/sessions/:id/audio", (c) => {
  const s = db.getSession(idOf(c));
  if (!s?.recording) return missing(c);
  const from = z.coerce.number().min(0).parse(c.req.query("from") ?? 0);
  const to = z.coerce.number().min(from).max(from + 600).parse(c.req.query("to") ?? from + 600);
  return c.body(new Uint8Array(wav(slice(s.recording, from, to), 16000)), 200, { "content-type": "audio/wav" });
});
api.get("/progress", (c) => c.json(progress()));
api.all("*", missing);
app.route("/api", api);

/* ---- The web app ---- */

const dist = path.relative(process.cwd(), path.join(root, "web/dist")) || ".";
if (!existsSync(path.join(dist, "index.html"))) console.warn("The interface is not built yet. Run: npm run build");
app.use("/assets/*", async (c, next) => {
  await next();
  if (c.res.ok) c.header("cache-control", "public, max-age=31536000, immutable");
});
app.use("*", serveStatic({ root: dist }));
app.get("*", serveStatic({ path: path.join(dist, "index.html") }));

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, () => {
  console.log(`\n  Vlot is running. Open http://localhost:${config.port}\n`);
  if (localSpeechReady()) warmUp().catch((e) => console.error("The local speech models could not be loaded:", e.message));
});
server.on("error", (e: NodeJS.ErrnoException) => {
  console.error(e.code === "EADDRINUSE" ? `Port ${config.port} is already in use. Is Vlot already running? Open http://localhost:${config.port}` : e);
  process.exit(1);
});

const sockets = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
server.on("upgrade", (req, socket, head) => {
  const refuse = (code: number) => socket.end(`HTTP/1.1 ${code} Refused\r\nConnection: close\r\n\r\n`);
  const url = new URL(req.url ?? "/", "http://localhost");
  const cookie = /(?:^|;\s*)vlot=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
  if (url.pathname !== "/api/talk" || !req.headers.origin || !sameSite(req.headers.host, req.headers.origin)) return refuse(403);
  if (!checkToken(cookie)) return refuse(401);
  const session = db.getSession(Number(url.searchParams.get("session")) || 0);
  // Each conversation can be opened once, so a page reload never starts a second paid connection.
  if (!session || session.status !== "talking" || session.turns.length || opened.has(session.id)) return refuse(409);
  opened.add(session.id);
  sockets.handleUpgrade(req, socket, head, (ws) => void new Talk(session.id, session.engine as EngineId, ws).start());
});
const opened = new Set<number>();

deleteOldRecordings();
setInterval(deleteOldRecordings, 12 * 3600_000).unref();

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await Promise.race([endAll(), new Promise((r) => setTimeout(r, 4000))]);
    process.exit(0);
  });
}
