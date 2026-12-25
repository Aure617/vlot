import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { startMock, tone, type Mock } from "./mock.ts";
import { startApp, type App } from "./server.ts";
import { wav } from "../server/speech/audio.ts";

let mock: Mock;
let app: App;
const services = () => ({ GEMINI_BASE_URL: mock.url, OPENAI_BASE_URL: mock.url, OPENROUTER_BASE_URL: `${mock.url}/openrouter`, ANTHROPIC_BASE_URL: mock.url });
before(async () => {
  mock = await startMock();
  app = await startApp(services());
});
after(async () => {
  await app.stop();
  await mock.close();
});

test("nothing is ready without keys, and the app says why", async () => {
  const { data } = await app.call("GET", "/status");
  assert.equal(data.activeEngine, null);
  assert.deepEqual(data.engines.map((e: any) => e.missing), ["gemini-key", "openai-key", "gemini-key", "speech-models"]);
  assert.equal((await app.call("POST", "/sessions", { resourceId: null, mode: "chat" })).data.error, "no-engine");
});

test("keys are stored privately and never sent back", async () => {
  const { data } = await app.call("PUT", "/keys", { gemini: "test-gemini", openrouter: "test-openrouter" });
  assert.deepEqual(data.keys, { gemini: true, openai: false, anthropic: false, openrouter: true });
  assert.ok(!JSON.stringify(data).includes("test-gemini"));
  assert.equal(statSync(path.join(app.dataDir, "keys.json")).mode & 0o777, 0o600);
  assert.equal(data.activeEngine, "gemini-live");
  assert.equal(data.text.provider, "openrouter");
});

test("other websites cannot use the app", async () => {
  assert.equal((await app.call("GET", "/status", undefined, { origin: "https://evil.example" })).status, 403);
  assert.equal((await fetch(`${app.base}/api/settings`, { method: "PUT", body: "{}" })).status, 403);
  await assert.rejects(app.talk(1, "https://evil.example"));
  const { status } = await new Promise<{ status: number }>((done) => {
    import("node:http").then(({ request }) => request({ port: app.port, path: "/api/status", headers: { host: "rebind.example" } }, (r) => { r.resume(); done({ status: r.statusCode! }); }).end());
  });
  assert.equal(status, 403);
});

test("bad input gets a clear answer instead of a crash", async () => {
  assert.equal((await app.call("PUT", "/settings", { patience: 99 })).status, 400);
  assert.equal((await app.call("PUT", "/settings", { feeds: ["file:///etc/passwd"] })).status, 400);
  assert.equal((await app.call("POST", "/resources", { text: "Te kort." })).data.error, "too-short");
  assert.equal((await app.call("POST", "/resources", { url: "javascript:alert(1)" })).status, 422);
  assert.equal((await app.call("GET", "/resources/999")).status, 404);
  assert.equal((await app.call("GET", "/resources/abc")).status, 400);
});

let lesson: any;
test("a link becomes a lesson with words", async () => {
  const { data } = await app.call("POST", "/resources", { url: `${mock.url}/article` });
  lesson = await app.until(`/resources/${data.id}`, (r) => r.status === "ready" || r.status === "error");
  assert.equal(lesson.status, "ready", lesson.error);
  assert.match(lesson.text, /NMBS/);
  assert.doesNotMatch(lesson.text, /Inloggen|alert/);
  assert.equal(lesson.cards.length, 4);
  assert.equal((await app.call("POST", "/resources", { url: `${mock.url}/article` })).data.id, data.id, "the same link is not imported twice");
  const ask = mock.log.find((l) => l.path === "/openrouter/chat/completions")!.body;
  assert.equal(ask.model, "deepseek/deepseek-v4.1-flash-1214");
  assert.equal(ask.provider.data_collection, "deny");
});

test("suggestions come from the chosen feeds, and a dead feed does not hide the rest", async () => {
  await app.call("PUT", "/settings", { feeds: [`${mock.url}/feed.xml`, `${mock.url}/missing.xml`] });
  const { data } = await app.call("GET", "/suggestions");
  assert.equal(data.items[0].title, "Meer treinen in het weekend");
  assert.equal(data.failed.length, 1);
});

test("Google voice, tap to talk: full conversation, reconnection, then corrections", async () => {
  mock.dropAfterTurn = 2;
  mock.live.length = 0;
  const { data } = await app.call("POST", "/sessions", { resourceId: lesson.id, mode: "retell" });
  const talk = await app.talk(data.id);
  const ready: any = talk.seen.find((m) => m.type === "ready") ?? (await talk.next((m) => m.type === "ready"));
  assert.equal(ready.transport, "socket");
  assert.equal(ready.turnStyle, "tap");
  for (let turn = 0; turn < 3; turn++) {
    if (!talk.seen.slice(-1).some((m) => m.type === "state" && m.state === "listening")) await talk.next((m) => m.type === "state" && m.state === "listening");
    if (turn === 2) await new Promise((r) => setTimeout(r, 400)); // the mock dropped the line after turn 2
    talk.send({ type: "playing", on: true });
    talk.send({ type: "playing", on: false });
    talk.send({ type: "turn_start" });
    for (let i = 0; i < 12; i++) talk.mic(tone(0.1, 16000));
    const answered = talk.next((m) => m.type === "caption" && m.who === "partner" && m.final);
    talk.send({ type: "turn_end" });
    await answered;
  }
  assert.equal(mock.live.filter((e) => e === "interaction.connect").length, 2, "it reconnected once");
  assert.ok(talk.audio() > 24000, "the partner's voice reached the browser");
  assert.ok(talk.seen.some((m) => m.type === "word"), "a studied word lit up");
  await talk.next((m) => m.type === "state" && m.state === "listening");
  talk.send({ type: "end" });
  await talk.next((m) => m.type === "ended");

  const s = await app.until(`/sessions/${data.id}`, (x) => ["done", "error", "empty"].includes(x.status));
  assert.equal(s.status, "done", s.error);
  const mine = s.turns.filter((t: any) => t.who === "you");
  assert.equal(mine.length, 3);
  assert.match(mine[0].text, /gisteren ik heb/, "the literal transcript replaced the tidy live one");
  assert.equal(s.feedback.mistakes.length, 1, "the same mistake is listed once and nothing is invented");
  assert.match(s.feedback.mistakes[0].why, /le verbe passe avant le sujet/);
  assert.equal(s.feedback.upgrades.length, 0, "a quote he never said is dropped");
  assert.deepEqual(s.feedback.covered.length, 1);
  assert.ok(s.feedback.wordsUsed.includes("vertraging"));
  assert.ok(s.cost > 0 && s.cost < 0.05);
  assert.ok(s.yourSeconds > 3 && s.yourSeconds < 5, `spoke ${s.yourSeconds} s`);
  assert.equal(s.recording, undefined, "file paths stay on the server");

  const clip = await fetch(`${app.base}/api/sessions/${data.id}/audio?from=${mine[0].from}&to=${mine[0].to}`);
  assert.ok((await clip.arrayBuffer()).byteLength > 30000);
  await assert.rejects(app.talk(data.id), "a finished conversation cannot be reopened");
});

test("the help buttons reach the partner as instructions", async () => {
  const { data } = await app.call("POST", "/sessions", { resourceId: null, mode: "chat" });
  const talk = await app.talk(data.id);
  await talk.next((m) => m.type === "state" && m.state === "listening");
  const before = mock.live.filter((e) => e === "input").length;
  talk.send({ type: "say", what: "unstick" });
  await talk.next((m) => m.type === "caption" && m.who === "partner" && m.final);
  assert.equal(mock.live.filter((e) => e === "input").length, before + 1);
  talk.send({ type: "end" });
  const s = await app.until(`/sessions/${data.id}`, (x) => ["done", "error", "empty"].includes(x.status));
  assert.equal(s.status, "empty", "saying nothing is not an error");
});

test("Google voice, hands-free: silence settings are sent and turns are detected", async () => {
  await app.call("PUT", "/settings", { turnStyle: "auto", patience: 1 });
  const { data } = await app.call("POST", "/sessions", { resourceId: null, mode: "chat" });
  const talk = await app.talk(data.id);
  await talk.next((m) => m.type === "state" && m.state === "listening");
  const made = mock.log.filter((l) => l.path === "/v1beta/interactions" && l.body.model === "gemini-live-1").at(-1)!.body;
  assert.deepEqual(made.generation_config.audio_config, { input_stream: "audio/pcm;rate=16000", vad_mode: "auto", end_of_speech_sensitivity: "low", silence_duration_ms: 1000 });
  assert.equal(made.generation_config.speech_config[0].language, "nl", "it fell back from nl-BE");
  const answered = talk.next((m) => m.type === "caption" && m.who === "you" && m.final);
  for (let i = 0; i < 10; i++) talk.mic(tone(0.1, 16000));
  for (let i = 0; i < 15; i++) talk.mic(new Int16Array(1600));
  await answered;
  talk.send({ type: "end" });
  const s = await app.until(`/sessions/${data.id}`, (x) => ["done", "error", "empty"].includes(x.status));
  assert.equal(s.status, "done", s.error);
  await app.call("PUT", "/settings", { turnStyle: "tap" });
});

test("a refused key gives a readable error and costs nothing", async () => {
  mock.fail.set("/v1beta/interactions", { status: 403, body: "{}" });
  const { data } = await app.call("POST", "/sessions", { resourceId: null, mode: "chat" });
  const talk = await app.talk(data.id);
  const e: any = talk.seen.find((m) => m.type === "error") ?? (await talk.next((m) => m.type === "error"));
  assert.equal(e.code, "key");
  const s = await app.until(`/sessions/${data.id}`, (x) => x.status !== "talking" && x.status !== "analysing");
  assert.equal(s.cost, 0);
});

test("corrections can be retried after the text service fails", async () => {
  const { data } = await app.call("POST", "/sessions", { resourceId: null, mode: "chat" });
  const talk = await app.talk(data.id);
  await talk.next((m) => m.type === "state" && m.state === "listening");
  talk.send({ type: "turn_start" });
  for (let i = 0; i < 12; i++) talk.mic(tone(0.1, 16000));
  talk.send({ type: "turn_end" });
  await talk.next((m) => m.type === "caption" && m.who === "you" && m.final);
  mock.fail.set("/openrouter/chat/completions", { status: 402, body: "{}" });
  talk.ws.close(); // the browser disappears: nothing may be lost
  const broken = await app.until(`/sessions/${data.id}`, (x) => ["done", "error"].includes(x.status));
  assert.equal(broken.status, "error");
  assert.match(broken.error, /no credit/);
  await app.call("POST", `/sessions/${data.id}/retry`);
  assert.equal((await app.until(`/sessions/${data.id}`, (x) => x.status === "done")).feedback.mistakes.length, 1);
});

test("reviews move cards forward and backward", async () => {
  const cards = (await app.call("GET", "/cards")).data;
  const card = cards.find((c: any) => c.kind === "mistake");
  assert.equal(card.back, "Gisteren heb ik een artikel gelezen over de vertraging van de trein");
  const good = (await app.call("POST", `/cards/${card.id}/review`, { grade: "good" })).data;
  assert.ok(Date.parse(good.due) > Date.now());
  assert.equal((await app.call("POST", `/cards/${card.id}/review`, { grade: "again" })).data.interval, 0);
  assert.equal((await app.call("POST", `/cards/${card.id}/review`, { grade: "perfect" })).status, 400);
});

test("speech for reading aloud and spoken answers", async () => {
  const clip = await fetch(`${app.base}/api/speak?text=${encodeURIComponent("de vertraging")}`);
  assert.equal(clip.headers.get("content-type"), "audio/wav");
  assert.equal(Buffer.from(await clip.arrayBuffer()).subarray(0, 4).toString(), "RIFF");
  const said = await fetch(`${app.base}/api/listen?expected=${encodeURIComponent("gisteren heb ik een artikel gelezen over de vertraging van de trein")}`, { method: "POST", headers: { "x-vlot": "1" }, body: new Uint8Array(tone(1, 16000).buffer as ArrayBuffer) });
  const d: any = await said.json();
  assert.match(d.text, /gisteren ik heb/);
  assert.equal(d.words.length, 12);
});

test("an uploaded recording is transcribed and can be played back in parts", { skip: !existsSync("/usr/bin/afconvert") }, async () => {
  const up = await fetch(`${app.base}/api/resources/upload?name=${encodeURIComponent("Mijn podcast.wav")}`, { method: "POST", headers: { "x-vlot": "1" }, body: new Uint8Array(wav(tone(3, 16000), 16000)) });
  const { id } = (await up.json()) as { id: number };
  const r = await app.until(`/resources/${id}`, (x) => x.status === "ready" || x.status === "error");
  // The mock always hears the same eleven words, which is under the limit for a lesson.
  assert.equal(r.error, "no-speech");
  assert.equal(r.title, "Mijn podcast");
  const part = await fetch(`${app.base}/api/resources/${id}/media`, { headers: { range: "bytes=0-99" } });
  assert.equal(part.status, 206);
  assert.equal((await part.arrayBuffer()).byteLength, 100);
  assert.equal((await fetch(`${app.base}/api/resources/upload?name=x.exe`, { method: "POST", headers: { "x-vlot": "1" }, body: "MZ" })).status, 422);
});

test("progress adds everything up", async () => {
  const { data } = await app.call("GET", "/progress");
  assert.equal(data.streak, 1);
  assert.equal(data.days.length, 84);
  assert.equal(data.topMistakes[0].kind, "word-order");
  assert.ok(data.totals.yourMinutes > 0 && data.totals.cost > 0);
});

test("Claude is used when only its key is set, with the format it documents", async () => {
  await app.call("PUT", "/keys", { openrouter: "", anthropic: "test-anthropic" });
  const { data } = await app.call("POST", "/lookup", { query: "syndicat", direction: "to-dutch" });
  assert.equal(data.term, "de vakbond");
  const asked = mock.log.filter((l) => l.path === "/v1/messages").at(-1)!.body;
  assert.equal(asked.model, "claude-haiku-5-5");
  assert.equal(asked.output_config.effort, "low");
});

test("a word comes with other sentences, and a passage with its translation", async () => {
  const word = (await app.call("POST", "/examples", { term: "de vakbond", translation: "le syndicat" })).data;
  assert.equal(word.examples.length, 3, "a repeated sentence is dropped");
  assert.equal(word.combinations[0].dutch, "lid worden van een vakbond");
  const calls = mock.log.length;
  await app.call("POST", "/examples", { term: "de vakbond", translation: "le syndicat" });
  assert.equal(mock.log.length, calls, "asked again, answered from memory");
  const passage = (await app.call("POST", "/translate", { text: "De vakbonden vragen meer personeel.", context: "" })).data;
  assert.equal(passage.translation, "Les syndicats demandent plus de personnel.");
  assert.equal(passage.expressions[0].dutch, "het personeel");
  assert.equal((await app.call("POST", "/translate", { text: "a".repeat(701) })).status, 400);
});

test("the language model is installed from the app", async () => {
  const fresh = await startApp({ OLLAMA_URL: mock.url });
  try {
    const first = (await fresh.call("GET", "/status")).data;
    assert.equal(first.ollamaRunning, true);
    assert.equal(first.localModel.installed, false);
    await fresh.call("POST", "/setup", { what: "model" });
    const done = await fresh.until("/status", (s) => s.setup?.percent === 100 || s.setup?.error);
    assert.equal(done.setup.error, null);
    assert.equal(done.text.provider, "ollama");
    assert.equal(done.text.model, first.localModel.name);
  } finally {
    await fresh.stop();
  }
});

test("daily limit on paid minutes, and the hard stop", async () => {
  const strict = await startApp({ ...services(), GEMINI_API_KEY: "test-gemini", MAX_SESSION_MINUTES: "0.55", DAILY_PAID_MINUTES: "0.6" });
  try {
    const { data } = await strict.call("POST", "/sessions", { resourceId: null, mode: "chat" });
    const talk = await strict.talk(data.id);
    const end: any = await talk.next((m) => m.type === "ended", 45_000);
    assert.equal(end.reason, "time");
    assert.equal((await strict.call("POST", "/sessions", { resourceId: null, mode: "chat" })).data.error, "budget");
  } finally {
    await strict.stop();
  }
});

test("with a password, everything is closed until login", async () => {
  const locked = await startApp({ ...services(), APP_PASSWORD: "geheim-woord" });
  try {
    assert.equal((await locked.call("GET", "/status")).status, 401);
    assert.equal((await locked.call("GET", "/speak?text=x")).status, 401);
    assert.equal((await locked.call("POST", "/login", { password: "fout" })).status, 401);
    const ok = await locked.call("POST", "/login", { password: "geheim-woord" });
    const cookie = ok.headers.get("set-cookie")!;
    assert.match(cookie, /HttpOnly/);
    assert.equal((await locked.call("GET", "/status", undefined, { cookie: cookie.split(";")[0]! })).status, 200);
    for (let i = 0; i < 10; i++) await locked.call("POST", "/login", { password: "fout" });
    assert.equal((await locked.call("POST", "/login", { password: "geheim-woord" })).status, 429);
  } finally {
    await locked.stop();
  }
});

test("the interface is served with a strict content policy", { skip: !existsSync("web/dist/index.html") }, async () => {
  const page = await fetch(app.base);
  assert.match(await page.text(), /id="root"/);
  assert.match(page.headers.get("content-security-policy") ?? "", /script-src 'self'/);
  const script = /src="(\/assets\/[^"]+)"/.exec(readFileSync("web/dist/index.html", "utf8"))![1]!;
  assert.match((await fetch(app.base + script)).headers.get("cache-control") ?? "", /immutable/);
});
