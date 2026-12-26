/**
 * Stand-ins for the paid services, so the whole app can be tested without a key or a cent.
 * They refuse requests that do not match the providers' documentation (read on 25 December 2026).
 * They prove that we speak the documented protocol, not that the real services behave the same way.
 */
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";
import { wav } from "../server/speech/audio.ts";
import { fakeYtDlp } from "./fake-yt-dlp.ts";

export const LESSON = {
  title: "Meer treinen in het weekend",
  summary: "De NMBS laat vanaf januari meer treinen rijden in het weekend. Vooral jongeren en toeristen hebben daar baat bij.",
  level: "B1",
  key_points: ["De NMBS laat meer treinen rijden in het weekend.", "Vooral de lijn naar de kust wordt drukker.", "De vakbonden vragen meer personeel."],
  words: [
    { kind: "noun", term: "de dienstregeling", translation: "l'horaire", example: "De nieuwe dienstregeling start in januari.", example_translation: "Le nouvel horaire commence en janvier.", note: "" },
    { kind: "verb", term: "aanwerven", translation: "recruter", example: "De NMBS wil duizend mensen aanwerven.", example_translation: "La SNCB veut recruter mille personnes.", note: "Aux Pays-Bas : aannemen." },
    { kind: "noun", term: "vertraging", translation: "retard", example: "De trein heeft tien minuten vertraging.", example_translation: "Le train a dix minutes de retard.", note: "" },
    { kind: "verb", term: "klagen over", translation: "se plaindre de", example: "Reizigers klagen over de prijs.", example_translation: "Les voyageurs se plaignent du prix.", note: "" },
  ],
  questions: ["Hoe vaak neem jij de trein?", "Wat zou jij verbeteren?"],
  debate: { statement: "Het openbaar vervoer moet gratis zijn.", for: ["Minder auto's."], against: ["Het kost te veel."] },
};
const LOOKUP = { kind: "noun", term: "de vakbond", translation: "le syndicat", example: "De vakbond vraagt meer personeel.", example_translation: "Le syndicat demande plus de personnel.", note: "" };

export const EXAMPLES = {
  examples: [
    { dutch: "Ben jij lid van een vakbond?", translation: "Es-tu membre d'un syndicat ?" },
    { dutch: "De vakbond heeft gisteren gestaakt.", translation: "Le syndicat a fait grève hier." },
    { dutch: "Mijn zus werkt voor de vakbond.", translation: "Ma sœur travaille pour le syndicat." },
    { dutch: "Mijn zus werkt voor de vakbond.", translation: "Doublon" },
  ],
  combinations: [{ dutch: "lid worden van een vakbond", translation: "adhérer à un syndicat" }],
};
export const TRANSLATION = { translation: "Les syndicats demandent plus de personnel.", expressions: [{ dutch: "het personeel", translation: "le personnel" }] };

/** The second look at the corrections. The mock agrees with all of them. */
export const REVIEW = {
  why: [1, 2, 3].map((n) => ({ n, real: true, kind: "other", why: "Une règle." })),
  upgrades: [{ said: "deze zin heeft hij nooit gezegd", better: "die zin bestaat niet", why: "Inventé par le modèle." }],
  covered: [1, 9],
  praise: "Vous avez bien utilisé « vertraging ».",
  focus: "Travaillez l'inversion.",
};
/** Corrects the one mistake the test voice makes, and gets carried away once. */
const rewrite = (list: string) => ({
  sentences: [...list.matchAll(/^(\d+)\. (.+)$/gm)].map((m) => ({ n: Number(m[1]), corrected: m[2]!.replace(/gisteren ik heb/i, "Gisteren heb ik") })).concat({ n: 99, corrected: "Deze zin bestaat niet." }),
});
export const REPLY = "Dag! Fijn dat je er bent. Waarover ging het artikel?";

function answerFor(schema: { properties?: object }, asked: string): unknown {
  const keys = Object.keys(schema.properties ?? {});
  if (keys.includes("key_points")) return LESSON;
  if (keys.includes("sentences")) return rewrite(asked);
  if (keys.includes("praise")) return REVIEW;
  if (keys.includes("examples")) return EXAMPLES;
  if (keys.includes("expressions")) return TRANSLATION;
  return LOOKUP;
}

export interface Mock {
  url: string;
  log: { path: string; body: any }[];
  /** Set to make the next request to a path fail. */
  fail: Map<string, { status: number; body: string }>;
  live: string[];
  /** Answers WebRTC offers, supplied by the browser test. */
  answer: ((offer: string, provider: "google" | "openai") => Promise<string>) | null;
  refuseBelgian: boolean;
  /** Models that Ollama has installed. */
  pulled: string[];
  /** The program served as yt-dlp, and whether its checksum is wrong. */
  ytDlp: Buffer;
  badSum: boolean;
  dropAfterTurn: number;
  close(): Promise<void>;
}

const need = (ok: unknown, message: string) => {
  if (!ok) throw new Error(message);
};
const only = (o: object, allowed: string[], where: string) => {
  for (const k of Object.keys(o)) need(allowed.includes(k), `Unknown field "${k}" in ${where}`);
};

export function tone(seconds: number, rate = 24000): Int16Array {
  return Int16Array.from({ length: Math.floor(seconds * rate) }, (_, i) => Math.sin(i / 18) * 5000);
}

export async function startMock(): Promise<Mock> {
  const interactions = new Map<string, any>();
  let n = 0;
  const m: Mock = { url: "", log: [], fail: new Map(), live: [], answer: null, refuseBelgian: true, pulled: [], ytDlp: fakeYtDlp("old"), badSum: false, dropAfterTurn: 0, close: async () => {} };

  async function route(req: IncomingMessage, res: ServerResponse) {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks);
    const path = (req.url ?? "").split("?")[0]!;
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const body = req.headers["content-type"]?.includes("json") && raw.length ? JSON.parse(raw.toString()) : null;
    m.log.push({ path, body });
    const failure = m.fail.get(path);
    if (failure) {
      m.fail.delete(path);
      res.writeHead(failure.status, { "content-type": "application/json" });
      return res.end(failure.body);
    }
    const google = (status: number, message: string) => json(status, { error: { code: status, message, status: "INVALID_ARGUMENT" } });
    try {
      /* ---- Google ---- */
      if (path.startsWith("/v1beta/") && !path.startsWith("/v1beta/openai/")) {
        if (req.headers["x-goog-api-key"] !== "test-gemini") return google(400, "API key not valid. Please pass a valid API key.");
        if (path === "/v1beta/voices") return json(200, { voices: [{ id: "v1", display_name: "Kore", language_code: "en-US", gender: "FEMALE" }, { id: "v2", display_name: "Lotte", language_code: "nl-NL", gender: "FEMALE" }, { id: "v3", display_name: "Fien", language_code: "nl-BE", gender: "FEMALE" }] });
        const rtc = /^\/v1beta\/interactions\/([^/:]+):webrtc$/.exec(path);
        if (rtc) {
          const made = interactions.get(rtc[1]!);
          need(made, "No such interaction");
          need(made.generation_config?.audio_config?.vad_mode !== "manual", "Manual VAD is not supported over WebRTC");
          only(body, ["offer_sdp"], "the WebRTC request");
          return json(200, { answer_sdp: await m.answer!(body.offer_sdp, "google") });
        }
        if (path === "/v1beta/interactions") {
          only(body, ["model", "store", "system_instruction", "generation_config", "input", "response_format"], "the interaction");
          const g = body.generation_config ?? {};
          if (body.model === "gemini-transcribe-1") {
            need(body.input[0].type === "audio" && body.input[0].mime_type === "audio/wav", "Audio input expected");
            return json(200, { id: "t", steps: [{ type: "model_output", content: [{ type: "text", text: "gisteren ik heb een artikel gelezen over de vertraging van de trein" }] }] });
          }
          if (body.model === "gemini-3.8-flash-lite-tts") {
            return json(200, { id: "s", steps: [{ type: "model_output", content: [{ type: "audio", mime_type: "audio/wav", data: wav(tone(0.4), 24000).toString("base64") }] }] });
          }
          need(["gemini-live-1", "gemini-live-duplex-1"].includes(body.model), `Unknown model ${body.model}`);
          need(typeof body.system_instruction === "string" && body.system_instruction.length > 200, "system_instruction expected");
          only(g, ["speech_config", "audio_config", "thinking_level"], "generation_config");
          need(Array.isArray(g.speech_config), "speech_config is a list");
          if (m.refuseBelgian && g.speech_config[0].language === "nl-BE") return google(400, "Unsupported language code: nl-BE");
          const a = g.audio_config ?? {};
          only(a, ["input_stream", "vad_mode", "end_of_speech_sensitivity", "start_of_speech_sensitivity", "prefix_padding_ms", "silence_duration_ms", "activity_handling"], "audio_config");
          if (a.vad_mode === "manual") need(!a.end_of_speech_sensitivity && !a.silence_duration_ms, "Tuning fields are not allowed with manual VAD");
          if (body.model === "gemini-live-duplex-1") {
            need(!a.vad_mode && !a.silence_duration_ms, "Duplex takes no VAD settings");
            need(g.thinking_level !== "minimal", "Duplex does not support minimal thinking");
          }
          const id = `int_${++n}`;
          interactions.set(id, body);
          return json(200, { id, status: "in_progress" });
        }
      }
      /* ---- OpenAI voice ---- */
      if (path === "/v1/live/sessions") {
        if (req.headers.authorization !== "Bearer test-openai") return json(401, { error: { message: "Incorrect API key" } });
        only(body, ["session", "transport"], "the request");
        only(body.session, ["model", "instructions", "speech_eagerness", "audio", "delegation", "input"], "session");
        need(["low", "medium", "high"].includes(body.session.speech_eagerness), "speech_eagerness");
        need(!body.session.audio.format, "audio.format must be left out for WebRTC");
        for (const x of body.session.input) need(x.type === "message" && x.content[0].type === "input_text", "input must hold messages");
        need(body.transport.type === "webrtc" && body.transport.sdp.startsWith("v=0"), "transport");
        return json(201, { session: { id: "live_1" }, transport: { type: "webrtc", sdp: await m.answer!(body.transport.sdp, "openai") } });
      }
      if (path === "/v1/audio/transcriptions") return json(200, { text: "gisteren ik heb een artikel gelezen" });
      if (path === "/v1/audio/speech") {
        res.writeHead(200, { "content-type": "audio/wav" });
        return res.end(wav(tone(0.4), 24000));
      }
      /* ---- Text: OpenAI-style (OpenRouter, Google, OpenAI) ---- */
      if (path.endsWith("/chat/completions")) {
        need(/^Bearer test-/.test(req.headers.authorization ?? ""), "key");
        const usage = { prompt_tokens: 1000, completion_tokens: 200, ...(path.startsWith("/openrouter") ? { cost: 0.0001 } : {}) };
        if (body.stream) {
          res.writeHead(200, { "content-type": "text/event-stream" });
          res.write(": keep-alive\n\n");
          for (const w of REPLY.split(/(?<= )/)) {
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: w } }] })}\n\n`);
            await new Promise((r) => setTimeout(r, 8));
          }
          res.write(`data: ${JSON.stringify({ choices: [], usage })}\n\ndata: [DONE]\n\n`);
          return res.end();
        }
        const f = body.response_format?.json_schema;
        need(f?.strict && f.schema, "json_schema expected");
        return json(200, { choices: [{ message: { content: JSON.stringify(answerFor(f.schema, body.messages.at(-1).content)) } }], usage });
      }
      /* ---- Claude ---- */
      if (path === "/v1/messages") {
        need(req.headers.authorization === "Bearer test-anthropic" || req.headers["x-api-key"] === "test-anthropic", "key");
        for (const k of ["temperature", "top_p", "top_k"]) need(!(k in body), `${k} is not accepted by Claude Haiku 5.5`);
        const usage = { input_tokens: 1000, output_tokens: 200 };
        if (!body.stream) {
          need(body.output_config?.format?.type === "json_schema", "output_config.format expected");
          return json(200, { id: "m", type: "message", role: "assistant", model: body.model, stop_reason: "end_turn", usage, content: [{ type: "thinking", thinking: "", signature: "x" }, { type: "text", text: JSON.stringify(answerFor(body.output_config.format.schema, body.messages.at(-1).content)) }] });
        }
        res.writeHead(200, { "content-type": "text/event-stream" });
        const send = (e: any) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
        send({ type: "message_start", message: { id: "m", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, usage } });
        send({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
        for (const w of REPLY.split(/(?<= )/)) send({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: w } });
        send({ type: "content_block_stop", index: 0 });
        send({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 200 } });
        send({ type: "message_stop" });
        return res.end();
      }
      /* ---- Ollama ---- */
      if (path === "/api/tags") return json(200, { models: m.pulled.map((name) => ({ name })) });
      if (path === "/api/pull") {
        const asked = JSON.parse(raw.toString()) as { model: string };
        res.writeHead(200, { "content-type": "application/x-ndjson" });
        for (const completed of [0, 3e9, 7e9]) res.write(`${JSON.stringify({ status: "pulling", total: 7e9, completed })}\n`);
        m.pulled.push(asked.model);
        return res.end(`${JSON.stringify({ status: "success" })}\n`);
      }
      /* ---- A news site ---- */
      if (path === "/article") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(`<html lang="nl"><head><title>Meer treinen in het weekend</title><meta property="og:site_name" content="Testkrant"></head><body><nav>Menu Inloggen</nav><article><h1>Meer treinen in het weekend</h1><p>De NMBS laat vanaf januari meer treinen rijden in het weekend. Vooral de lijn naar de kust wordt drukker, zegt de woordvoerder van het spoorbedrijf.</p><p>De vakbonden reageren tevreden, maar vragen ook meer personeel. Volgens hen klagen reizigers al maanden over vertraging en over treinen die plots worden afgeschaft.</p><p>De nieuwe dienstregeling start op tien januari. De NMBS wil dit jaar duizend mensen aanwerven, vooral treinbestuurders en technici, om de plannen waar te maken.</p></article><script>alert(1)</script></body></html>`);
      }
      /* ---- YouTube, through a stand-in for yt-dlp ---- */
      if (path === "/oembed") return json(200, { title: "Titel van de video" });
      if (path === "/ytdlp/SHA2-256SUMS") {
        const sum = createHash("sha256").update(m.ytDlp).digest("hex");
        return res.end(["yt-dlp_macos", "yt-dlp_linux", "yt-dlp_linux_aarch64"].map((f) => `${m.badSum ? sum.replace(/./g, "0") : sum}  ${f}`).join("\n"));
      }
      if (path.startsWith("/ytdlp/")) return res.end(m.ytDlp);
      /* ---- Apple's podcast directory, and Spotify's titles ---- */
      if (path === "/search" || path === "/lookup") {
        const q = new URLSearchParams((req.url ?? "").split("?")[1]);
        const show = { wrapperType: "track", kind: "podcast", collectionId: 77, collectionName: "Het Testkwartier", artistName: "Testkrant", feedUrl: `${m.url}/podcast.xml` };
        const episode = { wrapperType: "podcastEpisode", kind: "podcast-episode", collectionId: 77, trackId: 1001, trackName: "De trein, alweer te laat!", collectionName: "Het Testkwartier", episodeUrl: `${m.url}/episode.wav`, feedUrl: `${m.url}/podcast.xml`, trackTimeMillis: 250000, releaseDate: "2026-12-24T08:00:00Z" };
        if (path === "/lookup") return json(200, { results: q.get("id") === "77" ? [show, ...(q.get("entity") === "podcastEpisode" ? [episode] : [])] : [] });
        const term = q.get("term")!.toLowerCase();
        if (q.get("entity") === "podcastEpisode") return json(200, { results: term.includes("trein") ? [{ ...episode, trackName: "De trein naar zee" }, episode] : [] });
        return json(200, { results: term.includes("testkwartier") ? [show] : [] });
      }
      if (path === "/spotify/oembed") {
        const url = new URLSearchParams((req.url ?? "").split("?")[1]).get("url")!;
        return json(200, { title: url.includes("/episode/exclusive") ? "Alleen hier" : url.includes("/episode/") ? "De trein: alweer te laat" : "Het Testkwartier" });
      }
      if (path === "/podcast.xml") {
        res.writeHead(200, { "content-type": "application/rss+xml" });
        return res.end(`<?xml version="1.0"?><rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel><title>Het Testkwartier</title><itunes:image href="${m.url}/show.jpg"/><item><title>De trein, alweer te laat!</title><link>${m.url}/article</link><itunes:duration>250</itunes:duration><enclosure url="${m.url}/episode.wav" type="audio/wav" length="1"/></item></channel></rss>`);
      }
      if (path === "/episode.wav") {
        res.writeHead(200, { "content-type": "audio/wav" });
        return res.end(wav(tone(250, 16000), 16000));
      }
      /* ---- A YouTube channel, and a site that only announces its feed ---- */
      if (path === "/feeds/videos.xml") {
        if (!(req.url ?? "").endsWith("?channel_id=UCtestzender")) return json(404, {});
        const entry = (id: string, title: string, link: string) => `<entry><id>yt:video:${id}</id><title>${title}</title><link rel="alternate" href="${link}"/><published>2026-12-25T08:00:00+00:00</published><media:group><media:thumbnail url="https://i.ytimg.com/vi/${id}/hq.jpg"/><media:description>Over de trein.</media:description></media:group></entry>`;
        res.writeHead(200, { "content-type": "text/xml" });
        return res.end(`<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/"><title>Testzender</title>${entry("short000001", "Kort", "https://www.youtube.com/shorts/short000001")}${entry("written0001", "Met ondertitels", "https://www.youtube.com/watch?v=written0001")}</feed>`);
      }
      if (path === "/site") {
        res.writeHead(200, { "content-type": "text/html" });
        return res.end('<html><head><link rel="alternate" type="application/rss+xml" title="Nieuws" href="/feed.xml?a=1&amp;b=2"></head><body>Krant</body></html>');
      }
      if (path === "/feed.xml") {
        res.writeHead(200, { "content-type": "application/rss+xml" });
        return res.end(`<?xml version="1.0"?><rss version="2.0"><channel><title>Testkrant</title><item><title>Meer treinen in het weekend</title><link>${m.url}/article</link><description>Vanaf januari rijden er meer treinen.</description><pubDate>Fri, 25 Dec 2026 08:00:00 GMT</pubDate></item></channel></rss>`);
      }
      json(404, { error: { message: `No such path ${path}` } });
    } catch (e) {
      console.error("MOCK REFUSED", path, (e as Error).message);
      google(400, (e as Error).message);
    }
  }

  const server = createServer((req, res) => void route(req, res));
  const sockets = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    if (req.url !== "/v1beta/interactions/live" || req.headers["x-goog-api-key"] !== "test-gemini") return socket.destroy();
    sockets.handleUpgrade(req, socket, head, live);
  });

  /** Behaves like gemini-live-1: transcripts, audio, interruption, planned reconnections. */
  function live(ws: WebSocket) {
    let made: any = null;
    let turns = 0;
    let heard = 0;
    let quiet = 0;
    let speaking = false;
    let talking = false;
    let t = 0;
    const send = (e: object) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(e));
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const said = (source: string, text: string) => {
      const transcript_id = `tr${++n}_${++t}`;
      send({ event_type: "output.transcript.start", transcript_id, source });
      send({ event_type: "output.transcript.delta", transcript_id, transcription_type: "interim", text: text.slice(0, 12) });
      for (const w of text.split(/(?<= )/)) send({ event_type: "output.transcript.delta", transcript_id, transcription_type: "final", text: w });
      send({ event_type: "output.transcript.stop", transcript_id });
    };
    const reply = async () => {
      talking = true;
      send({ event_type: "interaction.status_update", status: "in_progress" });
      send({ event_type: "output.audio.start" });
      said("model", REPLY);
      const audio = tone(1.2);
      for (let i = 0; i < audio.length && talking; i += 4800) {
        send({ event_type: "output.audio.append", data: Buffer.from(audio.buffer, i * 2, Math.min(4800, audio.length - i) * 2).toString("base64") });
        await wait(20);
      }
      send({ event_type: "output.audio.stop" });
      send({ event_type: "interaction.status_update", status: "idle" });
      talking = false;
      if (m.dropAfterTurn && ++turns === m.dropAfterTurn) {
        m.dropAfterTurn = 0;
        send({ event_type: "interaction.requires_reconnection" });
        ws.close(1000);
      }
    };
    ws.on("message", (raw) => {
      const e = JSON.parse(raw.toString());
      m.live.push(e.event_type);
      const refuse = (message: string) => {
        console.error("MOCK REFUSED", message);
        send({ event_type: "error", error: { code: "INVALID_ARGUMENT", message } });
      };
      if (!made) {
        made = e.event_type === "interaction.connect" ? interactions.get(e.id) : null;
        if (!made) return refuse("The first event must be interaction.connect with a known id");
        return send({ event_type: "interaction.connected", id: e.id });
      }
      const manual = made.generation_config.audio_config?.vad_mode === "manual";
      switch (e.event_type) {
        case "input":
          if (e.content?.[0]?.type !== "text") return refuse("content must be a list of parts");
          return void reply();
        case "input.audio.activity_start":
          if (!manual) return refuse("activity_start needs manual VAD");
          if (talking) {
            talking = false;
            send({ event_type: "output.interrupted" });
          }
          speaking = true;
          heard = 0;
          return;
        case "input.audio.append": {
          const pcm = Buffer.from(e.data, "base64");
          if (!pcm.length || pcm.length % 2) return refuse("bad audio");
          heard += pcm.length / 2;
          if (!manual) {
            let sum = 0;
            for (let i = 0; i < pcm.length; i += 2) sum += Math.abs(pcm.readInt16LE(i));
            if (sum / (pcm.length / 2) > 150) [speaking, quiet] = [true, 0];
            else if (speaking && (quiet += pcm.length / 32) > (made.generation_config.audio_config.silence_duration_ms ?? 500)) {
              speaking = false;
              said("user", "gisteren heb ik een artikel gelezen over de vertraging");
              void reply();
            }
          }
          return;
        }
        case "input.audio.activity_end":
          if (!manual || !speaking) return refuse("activity_end without a start");
          speaking = false;
          if (heard > 1600) said("user", "gisteren heb ik een artikel gelezen over de vertraging");
          return void reply();
        case "interaction.complete":
          send({ event_type: "interaction.completed" });
          return ws.close(1000);
        default:
          refuse(`Unknown event ${e.event_type}`);
      }
    });
  }

  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  m.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  m.close = async () => {
    sockets.clients.forEach((c) => c.terminate());
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  };
  return m;
}
