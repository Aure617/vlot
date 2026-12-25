/** The free engine: hearing and speaking happen on this machine. Thinking is done by whichever text model is set up. */
import { createVad, speakLocal, transcribeLocal, VAD_WINDOW, warmUp, type Vad } from "../speech/local.ts";
import { toFloat, toInt16 } from "../speech/audio.ts";
import { streamReply, textModel, TextFailed, type TextModel } from "../text/llm.ts";
import { NUDGES, type Nudge } from "../../shared/nudges.ts";
import type { Engine, EngineOptions, Host } from "./engine.ts";

/** Cuts a growing text into pieces worth speaking: whole sentences, or a long clause for the first one. */
export function takeSentence(text: string, first: boolean): [string, string] | null {
  const end = /^([\s\S]*?[.!?…]["”')]*)(\s+|$)([\s\S]*)$/.exec(text);
  if (end && end[1]!.trim().length > 1 && (end[2] || !end[3])) {
    // "bv.", "enz." and "3.5" are not sentence ends.
    if (!/(?:\b(?:bv|bijv|enz|nl|dhr|mevr|mr|dr|ca|o\.a|d\.w\.z)\.|\d\.)$/i.test(end[1]!) && end[2]) return [end[1]!.trim(), end[3]!];
  }
  if (first) {
    const clause = /^([\s\S]{45,}?[,;:])\s+([\s\S]*)$/.exec(text);
    if (clause) return [clause[1]!.trim(), clause[2]!];
  }
  return null;
}

/** What the voice should not read aloud. */
export const speakable = (s: string) => s.replace(/[*_#`]+/g, "").replace(/\p{Extended_Pictographic}/gu, "").replace(/\((?:lacht|glimlacht|pauze)[^)]*\)/gi, "").replace(/\s+/g, " ").trim();

export class LocalEngine implements Engine {
  #o: EngineOptions;
  #host: Host;
  #model!: TextModel;
  #history: { role: "user" | "assistant"; content: string }[] = [];
  #turn: Int16Array[] | null = null;
  #vad: Vad | null = null;
  #rest = new Int16Array(0);
  #reply: AbortController | null = null;
  #talking = false;
  #stopped = false;

  constructor(o: EngineOptions, host: Host) {
    this.#o = o;
    this.#host = host;
  }

  async start() {
    const model = await textModel();
    if (!model) throw new TextFailed("No AI model is ready.");
    this.#model = model;
    this.#host.state("thinking");
    await warmUp();
    if (this.#o.turnStyle === "auto") this.#vad = createVad(this.#o.patience, 90, 0.35);
    void this.#answer("(Begin het gesprek nu.)");
  }

  audio(pcm: Int16Array) {
    if (this.#o.turnStyle === "tap") {
      this.#turn?.push(pcm);
      return;
    }
    const all = new Int16Array(this.#rest.length + pcm.length);
    all.set(this.#rest);
    all.set(pcm, this.#rest.length);
    let at = 0;
    for (; at + VAD_WINDOW <= all.length; at += VAD_WINDOW) this.#vad!.acceptWaveform(toFloat(all.subarray(at, at + VAD_WINDOW)));
    this.#rest = all.slice(at);
    const speaking = this.#vad!.isDetected();
    if (speaking && !this.#talking) {
      this.#talking = true;
      // The reply may be finished here and still be playing in the browser, so it is always told to stop.
      this.#interrupt();
      this.#host.state("listening");
    }
    while (!this.#vad!.isEmpty()) {
      const samples = this.#vad!.front(false).samples;
      this.#vad!.pop();
      this.#talking = false;
      void this.#heard(toInt16(samples));
    }
  }

  turnStart() {
    if (this.#o.turnStyle !== "tap") return;
    if (this.#reply) this.#interrupt();
    this.#turn = [];
    this.#host.state("listening");
  }

  turnEnd() {
    if (!this.#turn) return;
    const parts = this.#turn;
    this.#turn = null;
    const pcm = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      pcm.set(p, at);
      at += p.length;
    }
    void this.#heard(pcm);
  }

  async #heard(pcm: Int16Array) {
    this.#host.state("thinking");
    try {
      const text = await transcribeLocal(pcm);
      if (this.#stopped) return;
      if (!text) return void this.#host.state("listening");
      this.#host.caption("you", text, true);
      await this.#answer(text);
    } catch (e) {
      this.#host.fail("speech", e instanceof Error ? e.message : String(e));
    }
  }

  #interrupt() {
    this.#reply?.abort();
    this.#reply = null;
    this.#host.interrupted();
  }

  nudge(what: Nudge) {
    if (this.#reply) this.#interrupt();
    void this.#answer(`(Aanwijzing, niet hardop herhalen: ${NUDGES[what]})`);
  }

  async #answer(said: string) {
    this.#reply?.abort();
    const reply = new AbortController();
    this.#reply = reply;
    this.#host.state("thinking");
    // Two learner turns in a row (he was interrupted by a pause) become one.
    const last = this.#history.at(-1);
    if (last?.role === "user") last.content += ` ${said}`;
    else this.#history.push({ role: "user", content: said });
    if (this.#history.length > 24) this.#history.splice(1, 2);

    let text = "";
    let pending = "";
    let first = true;
    let speech: Promise<void> = Promise.resolve();
    const say = (sentence: string) => {
      const clean = speakable(sentence);
      if (!clean) return;
      speech = speech.then(async () => {
        if (reply.signal.aborted) return;
        const pcm = await speakLocal(clean, this.#o.slow ? 0.8 : 0.95);
        if (reply.signal.aborted || this.#stopped) return;
        text = text ? `${text} ${clean}` : clean;
        this.#host.state("speaking");
        this.#host.caption("partner", text, false);
        this.#host.speak(pcm);
      });
    };
    try {
      for await (const piece of streamReply(this.#model, { system: this.#o.prompt, messages: this.#history, maxTokens: 220 }, reply.signal, (usd) => this.#host.spent(usd))) {
        pending += piece;
        for (let cut = takeSentence(pending, first); cut; cut = takeSentence(pending, first)) {
          say(cut[0]);
          pending = cut[1];
          first = false;
        }
      }
      if (!reply.signal.aborted && pending.trim()) say(pending);
      await speech;
    } catch (e) {
      if (!reply.signal.aborted && !this.#stopped) this.#host.fail("text", e instanceof Error ? e.message : String(e));
    }
    if (text) {
      this.#history.push({ role: "assistant", content: text });
      this.#host.caption("partner", text, true);
    }
    if (this.#reply === reply) {
      this.#reply = null;
      if (!this.#stopped) this.#host.state("listening");
    }
  }

  async stop() {
    this.#stopped = true;
    this.#reply?.abort();
  }
}
