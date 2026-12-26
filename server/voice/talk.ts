/** One conversation: connects the browser to an engine, records the learner, and hands everything to the feedback. */
import type { WebSocket } from "ws";
import { config } from "../config.ts";
import { addSessionCost, countWords, fragileCards, getResource, getSession, paidSecondsToday, settings, spend, updateSession } from "../db.ts";
import { analyse } from "../lesson/feedback.ts";
import { usesTerm } from "../lesson/match.ts";
import { partnerPrompt } from "../lesson/partner.ts";
import { bytesOf, pcmOf, toInt16 } from "../speech/audio.ts";
import { clean } from "../speech/clean.ts";
import { speechReady, transcribe } from "../speech/index.ts";
import { localSpeechReady, transcribeLocal, transcribeLong } from "../speech/local.ts";
import { textModel } from "../text/llm.ts";
import { PRICE, type Engine, type EngineOptions, type Host } from "./engine.ts";
import { GeminiDuplex, GeminiLive } from "./gemini.ts";
import { GptLive } from "./gptlive.ts";
import { LocalEngine } from "./local.ts";
import { Recording, slice, speechSeconds } from "./recording.ts";
import type { Card, ClientMessage, EngineId, Segment, ServerMessage, Turn, TurnStyle } from "../../shared/types.ts";

type LiveTurn = Turn & { at: number };

export const paidSecondsLeft = () => (config.dailyPaidMinutes > 0 ? Math.max(0, config.dailyPaidMinutes * 60 - paidSecondsToday()) : null);

const active = new Map<number, Talk>();
export const endAll = () => Promise.all([...active.values()].map((t) => t.end("you")));

export class Talk implements Host {
  #id: number;
  #ws: WebSocket;
  #engineId: EngineId;
  #engine!: Engine;
  #style: TurnStyle;
  #recording: Recording;
  #turns: LiveTurn[] = [];
  #open: { you: string | null; partner: string | null } = { you: null, partner: null };
  #ids = new Map<string, string>();
  #n = 0;
  #words: Card[] = [];
  #lit = new Set<number>();
  #startedAt = 0;
  #partnerMs = 0;
  #playingSince = 0;
  #cost = 0;
  #maxSeconds: number;
  #timer: NodeJS.Timeout | null = null;
  #ended = false;
  #warned = false;
  #webrtc: boolean;

  constructor(id: number, engineId: EngineId, ws: WebSocket) {
    const s = settings();
    this.#id = id;
    this.#ws = ws;
    this.#engineId = engineId;
    this.#webrtc = engineId === "gpt-live" || engineId === "gemini-duplex";
    this.#style = this.#webrtc ? "auto" : s.turnStyle;
    this.#recording = new Recording(id);
    const left = engineId === "local" ? null : paidSecondsLeft();
    this.#maxSeconds = Math.floor(Math.min(config.maxSessionMinutes * 60, left ?? Infinity));
    active.set(id, this);
    ws.on("message", (data, binary) => {
      try {
        if (binary) this.#mic(pcmOf(data as Buffer));
        else this.#message(JSON.parse(data.toString()));
      } catch (e) {
        console.error("Conversation message failed:", e);
      }
    });
    ws.on("close", () => void this.end("you"));
    ws.on("error", () => void this.end("error"));
  }

  #tell(m: ServerMessage) {
    if (this.#ws.readyState === this.#ws.OPEN) this.#ws.send(JSON.stringify(m));
  }

  async start() {
    const session = getSession(this.#id)!;
    const s = settings();
    if (this.#maxSeconds < 30) {
      this.fail("budget", "Today's paid minutes are used up.");
      return;
    }
    const resource = session.resourceId ? getResource(session.resourceId) : null;
    this.#words = (resource?.cards ?? []).filter((c) => c.back.split(" ").length <= 6);
    const model = await textModel();
    const options: EngineOptions = {
      turnStyle: this.#style, patience: s.patience, slow: s.slowSpeech,
      voice: this.#engineId === "gpt-live" ? s.openaiVoice : s.geminiVoice,
      prompt: partnerPrompt({
        settings: s, mode: session.mode, resource,
        oldWords: fragileCards("word", 6, session.resourceId), oldMistakes: fragileCards("mistake", 4, null),
        compact: this.#engineId === "local" && model?.provider === "ollama",
      }),
    };
    this.#engine = this.#engineId === "gemini-live" ? new GeminiLive(options, this)
      : this.#engineId === "gemini-duplex" ? new GeminiDuplex(options)
      : this.#engineId === "gpt-live" ? new GptLive(options)
      : new LocalEngine(options, this);
    this.#tell({ type: "ready", engine: this.#engineId, transport: this.#webrtc ? "webrtc" : "socket", turnStyle: this.#style, helpers: this.#engineId !== "gemini-duplex", maxSeconds: this.#maxSeconds });
    if (!this.#webrtc) this.#begin();
    try {
      await this.#engine.start();
    } catch (e) {
      this.#failed(e);
    }
  }

  #failed(e: unknown) {
    const code = (e as { code?: string })?.code;
    this.fail(typeof code === "string" ? code : "provider", e instanceof Error ? e.message : String(e));
  }

  #begin() {
    if (this.#startedAt) return;
    this.#startedAt = Date.now();
    this.#timer = setInterval(() => this.#tick(), 1000);
  }

  get #elapsed() {
    return this.#startedAt ? (Date.now() - this.#startedAt) / 1000 : 0;
  }

  #tick() {
    if (!this.#warned && this.#elapsed > this.#maxSeconds - 60) {
      this.#warned = true;
      this.#tell({ type: "warning", code: this.#maxSeconds < config.maxSessionMinutes * 60 ? "budget" : "time" });
    }
    if (this.#elapsed > this.#maxSeconds) void this.end(this.#maxSeconds < config.maxSessionMinutes * 60 ? "budget" : "time");
  }

  #mic(pcm: Int16Array) {
    if (this.#ended || !pcm.length) return;
    this.#recording.add(pcm);
    if (!this.#webrtc) this.#engine?.audio(pcm);
  }

  #message(m: ClientMessage) {
    if (this.#ended) return;
    switch (m.type) {
      case "turn_start": {
        if (this.#open.you) break;
        const id = `t${++this.#n}`;
        this.#open.you = id;
        this.#turns.push({ id, who: "you", text: "", from: this.#recording.seconds, at: this.#recording.seconds });
        this.#engine.turnStart();
        break;
      }
      case "turn_end": {
        const turn = this.#turns.find((t) => t.id === this.#open.you);
        if (turn) turn.to = this.#recording.seconds;
        this.#engine.turnEnd();
        // The transcript arrives a moment later and still belongs to this turn.
        break;
      }
      case "say":
        this.#engine.nudge(m.what);
        break;
      case "playing":
        if (m.on && !this.#playingSince) this.#playingSince = Date.now();
        else if (!m.on && this.#playingSince) {
          this.#partnerMs += Date.now() - this.#playingSince;
          this.#playingSince = 0;
        }
        break;
      case "offer":
        if (!this.#engine.offer) break;
        this.#engine.offer(m.sdp).then((sdp) => this.#tell({ type: "answer", sdp }), (e) => this.#failed(e));
        break;
      case "provider_ready":
        this.#begin();
        break;
      case "heard":
        if (this.#webrtc) this.caption(m.who, String(m.text).slice(0, 4000), m.final, String(m.id));
        break;
      case "end":
        void this.end("you");
        break;
    }
  }

  /* ---- Host: what the engine reports ---- */

  speak(pcm: Int16Array) {
    if (this.#ws.readyState === this.#ws.OPEN && !this.#ended) this.#ws.send(bytesOf(pcm), { binary: true });
  }

  state(state: "listening" | "thinking" | "speaking") {
    this.#tell({ type: "state", state });
  }

  interrupted() {
    this.#tell({ type: "interrupted" });
  }

  spent(usd: number) {
    this.#cost += usd;
  }

  fail(code: string, message: string) {
    if (this.#ended) return;
    console.error(`Conversation ${this.#id} (${this.#engineId}): ${code}: ${message}`);
    this.#tell({ type: "error", code, message });
    void this.end("error");
  }

  caption(who: "you" | "partner", text: string, final: boolean, key?: string) {
    let id: string;
    const known = key ? this.#ids.get(key) : undefined;
    if (known) id = known;
    else if (who === "you" && this.#style === "tap") {
      // Tap-to-talk: everything heard belongs to the learner's current turn.
      id = this.#open.you ?? this.#turns.findLast((t) => t.who === "you")?.id ?? `t${++this.#n}`;
    } else id = this.#open[who] ?? `t${++this.#n}`;
    if (key) this.#ids.set(key, id);

    let turn = this.#turns.find((t) => t.id === id);
    if (!turn) {
      turn = { id, who, text: "", at: this.#recording.seconds };
      this.#turns.push(turn);
    }
    turn.text = text;
    this.#open[who] = final ? null : id;
    // Saved as we go, so a crash or a power cut loses nothing.
    if (final) updateSession(this.#id, { turns: this.#plainTurns(), recording: this.#recording.file });
    this.#tell({ type: "caption", id, who, text, final });
    if (who === "you") {
      for (const w of this.#words) {
        if (!this.#lit.has(w.id) && usesTerm(w.back, text)) {
          this.#lit.add(w.id);
          this.#tell({ type: "word", cardId: w.id });
        }
      }
    }
  }

  /* ---- Ending ---- */

  async end(reason: "you" | "time" | "budget" | "error") {
    if (this.#ended) return;
    this.#ended = true;
    active.delete(this.#id);
    if (this.#timer) clearInterval(this.#timer);
    if (this.#playingSince) this.#partnerMs += Date.now() - this.#playingSince;
    const elapsed = this.#elapsed;
    const open = this.#turns.find((t) => t.who === "you" && t.from !== undefined && t.to === undefined);
    if (open) open.to = this.#recording.seconds;
    this.#recording.close();
    updateSession(this.#id, { status: "analysing", billedSeconds: this.#engineId === "local" ? 0 : elapsed, partnerSeconds: this.#partnerMs / 1000, recording: this.#recording.file, turns: this.#plainTurns() });
    this.#tell({ type: "ended", reason });
    this.#ws.close();
    await this.#engine?.stop().catch(() => {});

    const cost = this.#webrtc ? (elapsed / 60) * PRICE.perMinute[this.#engineId] : this.#cost;
    addSessionCost(this.#id, cost);
    spend("conversation", cost);
    try {
      const pcm = slice(this.#recording.file, 0, Infinity);
      const turns = await this.#literalTurns(pcm);
      updateSession(this.#id, { yourSeconds: speechSeconds(pcm), turns });
      await analyse(this.#id);
    } catch (e) {
      updateSession(this.#id, { status: "error", error: e instanceof Error ? e.message : String(e), turns: this.#plainTurns() });
    }
  }

  #plainTurns(): Turn[] {
    return this.#turns.filter((t) => t.text.trim()).map(({ at: _at, ...t }) => ({ ...t, text: t.text.trim() }));
  }

  /**
   * Live transcripts are tuned for the partner, who should understand what was meant.
   * The feedback needs what was actually said, so the recording is transcribed again, word for word.
   */
  async #literalTurns(pcm: Int16Array): Promise<Turn[]> {
    if (!pcm.length || !speechReady()) return this.#plainTurns();
    if (this.#style === "tap") {
      for (const t of this.#turns) {
        if (t.who !== "you" || t.from === undefined || t.to === undefined || t.to - t.from < 0.4) continue;
        // On the local engine the live transcript already is the literal one.
        if (this.#engineId === "local" && t.text) continue;
        const text = await transcribe(pcm.subarray(Math.floor(t.from * 16000), Math.floor(t.to * 16000))).catch(() => "");
        if (countWords(text) * 2 >= countWords(t.text)) t.text = text || t.text;
      }
      return this.#plainTurns();
    }
    if (!localSpeechReady()) return this.#plainTurns();
    return weave(await transcribeLong(toInt16(clean(pcm)), transcribeLocal, undefined, 0.3), this.#turns);
  }
}

/** Hands-free: rebuilds the learner's turns from the recording and places them between the partner's. */
export function weave(segments: Segment[], live: LiveTurn[]): Turn[] {
  const partner = live.filter((t) => t.who === "partner" && t.text.trim());
  if (!segments.length) return live.filter((t) => t.text.trim()).map(({ at: _at, ...t }) => t);
  const items: (LiveTurn | Segment)[] = [...partner, ...segments].sort((a, b) => ("at" in a ? a.at : a.start) - ("at" in b ? b.at : b.start));
  const out: Turn[] = [];
  let n = 0;
  for (const item of items) {
    if ("at" in item) {
      out.push({ id: item.id, who: "partner", text: item.text.trim() });
      continue;
    }
    const last = out.at(-1);
    if (last?.who === "you" && item.start - (last.to ?? 0) < 12) {
      last.text += ` ${item.text}`;
      last.to = item.end;
    } else out.push({ id: `y${++n}`, who: "you", text: item.text, from: item.start, to: item.end });
  }
  return out;
}
