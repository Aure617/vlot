/**
 * Google's Live Interactions API.
 * - gemini-live-1 talks through this server, so the learner decides when his turn is over.
 * - gemini-live-duplex-1 connects the browser straight to Google over WebRTC, as Google recommends.
 */
import WebSocket from "ws";
import { apiKey, config } from "../config.ts";
import { bytesOf, pcmOf } from "../speech/audio.ts";
import { NUDGES, type Nudge } from "../../shared/nudges.ts";
import { PRICE, type Engine, type EngineOptions, type Host } from "./engine.ts";

const url = (path: string) => `${config.geminiUrl}/v1beta/${path}`;
const headers = () => ({ "content-type": "application/json", "x-goog-api-key": apiKey("gemini") });

export class ProviderError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

async function post(path: string, body: unknown): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url(path), { method: "POST", headers: headers(), body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  } catch {
    throw new ProviderError("network", "Could not reach Google.");
  }
  if (res.ok) return res.json();
  const text = (await res.text().catch(() => "")).slice(0, 400);
  if (res.status === 401 || res.status === 403 || /API key not valid/i.test(text)) throw new ProviderError("key", `Google refused the key. ${text}`);
  if (res.status === 429) throw new ProviderError("limit", `Google says the limit is reached. ${text}`);
  throw new ProviderError(res.status === 400 ? "rejected" : "provider", `Google answered ${res.status}. ${text}`);
}

/** Google lists "nl" but not "nl-BE". We ask for the Belgian accent first and settle for "nl" if it is refused. */
async function createInteraction(body: (language: string) => unknown): Promise<string> {
  try {
    return (await post("interactions", body("nl-BE"))).id;
  } catch (e) {
    if (!(e instanceof ProviderError) || e.code !== "rejected") throw e;
    return (await post("interactions", body("nl"))).id;
  }
}

export class GeminiLive implements Engine {
  #ws: WebSocket | null = null;
  #id = "";
  #o: EngineOptions;
  #host: Host;
  #stopped = false;
  #open = false;
  #retries = 0;
  /** What was said while the line was being restored. Google keeps the conversation, so it only needs the missing part. */
  #waiting: string[] = [];
  #transcripts = new Map<string, { who: "you" | "partner"; text: string }>();

  constructor(o: EngineOptions, host: Host) {
    this.#o = o;
    this.#host = host;
  }

  async start() {
    const manual = this.#o.turnStyle === "tap";
    this.#id = await createInteraction((language) => ({
      model: "gemini-live-1",
      store: false,
      system_instruction: this.#o.prompt,
      generation_config: {
        speech_config: [{ ...(this.#o.voice ? { voice: this.#o.voice } : {}), language }],
        audio_config: manual
          ? { input_stream: "audio/pcm;rate=16000", vad_mode: "manual" }
          : { input_stream: "audio/pcm;rate=16000", vad_mode: "auto", end_of_speech_sensitivity: "low", silence_duration_ms: Math.round(this.#o.patience * 1000) },
      },
    }));
    await this.#connect();
    this.#host.state("thinking");
    this.#send({ event_type: "input", content: [{ type: "text", text: "Begin het gesprek nu." }] });
  }

  #connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${url("interactions/live").replace(/^http/, "ws")}`, { headers: { "x-goog-api-key": apiKey("gemini") } });
      this.#ws = ws;
      this.#open = false;
      let open = false;
      const timer = setTimeout(() => {
        ws.terminate();
        reject(new ProviderError("network", "Google did not answer in time."));
      }, 20_000);
      ws.on("open", () => ws.send(JSON.stringify({ event_type: "interaction.connect", id: this.#id })));
      ws.on("message", (raw) => {
        const batch = JSON.parse(raw.toString());
        for (const event of Array.isArray(batch) ? batch : [batch]) {
          if (event.event_type === "interaction.connected" || event.event_type === "interaction.created") {
            if (!open) {
              open = this.#open = true;
              clearTimeout(timer);
              for (const text of this.#waiting.splice(0)) ws.send(text);
              resolve();
            }
          } else if (event.event_type === "error" && !open) {
            clearTimeout(timer);
            reject(new ProviderError("provider", event.error?.message ?? "Google closed the connection."));
          } else this.#on(event);
        }
      });
      ws.on("error", (e) => {
        clearTimeout(timer);
        if (!open) reject(new ProviderError("network", e.message));
      });
      ws.on("close", (_code, reason) => {
        clearTimeout(timer);
        if (!open) return reject(new ProviderError("provider", reason.toString() || "Google closed the connection."));
        if (this.#stopped || this.#ws !== ws) return;
        // Google restarts its servers now and then. The conversation itself survives under the same id.
        if (this.#retries++ > 4) return this.#host.fail("provider", "The connection to Google was lost.");
        this.#connect().catch((e) => this.#host.fail(e.code ?? "network", e.message));
      });
    });
  }

  #send(event: Record<string, unknown>) {
    const text = JSON.stringify(event);
    if (this.#open && this.#ws?.readyState === WebSocket.OPEN) this.#ws.send(text);
    else if (!this.#stopped && this.#waiting.length < 1200) this.#waiting.push(text);
  }

  #on(event: any) {
    switch (event.event_type) {
      case "output.audio.append": {
        const pcm = pcmOf(Buffer.from(event.data ?? "", "base64"));
        this.#host.spent((pcm.length / 24000 / 60) * PRICE.geminiSpoken);
        this.#host.speak(pcm);
        break;
      }
      case "output.transcript.start":
        this.#transcripts.set(event.transcript_id, { who: event.source === "user" ? "you" : "partner", text: "" });
        break;
      case "output.transcript.delta": {
        if (!event.text) break;
        const t = this.#transcripts.get(event.transcript_id) ?? { who: event.source === "user" ? ("you" as const) : ("partner" as const), text: "" };
        this.#transcripts.set(event.transcript_id, t);
        if (event.transcription_type === "interim") this.#host.caption(t.who, t.text + event.text, false, event.transcript_id);
        else {
          t.text += event.text;
          this.#host.caption(t.who, t.text, false, event.transcript_id);
        }
        break;
      }
      case "output.transcript.stop": {
        const t = this.#transcripts.get(event.transcript_id);
        if (t?.text) this.#host.caption(t.who, t.text, true, event.transcript_id);
        this.#transcripts.delete(event.transcript_id);
        break;
      }
      case "output.interrupted":
        this.#host.interrupted();
        break;
      case "interaction.status_update":
        this.#retries = 0;
        if (event.status === "idle") this.#host.state("listening");
        else if (event.status === "failed") this.#host.fail("provider", "Google stopped the conversation.");
        break;
      case "interaction.requires_reconnection":
        this.#open = false;
        this.#ws?.close(1000);
        break;
      case "error":
        this.#host.fail("provider", event.error?.message ?? "Unknown error from Google.");
        break;
    }
  }

  audio(pcm: Int16Array) {
    this.#host.spent((pcm.length / 16000 / 60) * PRICE.geminiHeard);
    this.#send({ event_type: "input.audio.append", data: bytesOf(pcm).toString("base64") });
  }
  turnStart() {
    if (this.#o.turnStyle === "tap") this.#send({ event_type: "input.audio.activity_start" });
  }
  turnEnd() {
    if (this.#o.turnStyle === "tap") this.#send({ event_type: "input.audio.activity_end" });
  }
  nudge(what: Nudge) {
    this.#host.state("thinking");
    this.#send({ event_type: "input", content: [{ type: "text", text: `(Aanwijzing voor jou, niet hardop herhalen: ${NUDGES[what]})` }] });
  }
  async stop() {
    this.#stopped = true;
    const ws = this.#ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    this.#send({ event_type: "interaction.complete" });
    await new Promise<void>((done) => {
      const timer = setTimeout(done, 1500);
      ws.once("close", () => (clearTimeout(timer), done()));
      ws.on("message", (raw) => raw.toString().includes("interaction.completed") && (clearTimeout(timer), done()));
    });
    ws.close();
  }
}

export class GeminiDuplex implements Engine {
  #o: EngineOptions;
  #id = "";
  constructor(o: EngineOptions) {
    this.#o = o;
  }
  async start() {}
  async offer(sdp: string) {
    // A second offer means Google asked us to reconnect: same conversation, new line.
    this.#id ||= await createInteraction((language) => ({
      model: "gemini-live-duplex-1",
      store: false,
      system_instruction: `${this.#o.prompt}\n\nBegin zelf het gesprek zodra de verbinding er is. Onderbreek hem niet wanneer hij een woord zoekt: wacht rustig.`,
      generation_config: { thinking_level: "low", speech_config: [{ ...(this.#o.voice ? { voice: this.#o.voice } : {}), language }] },
    }));
    const answer = await post(`interactions/${this.#id}:webrtc`, { offer_sdp: sdp });
    if (typeof answer.answer_sdp !== "string") throw new ProviderError("provider", "Google sent no connection answer.");
    return answer.answer_sdp as string;
  }
  audio() {}
  turnStart() {}
  turnEnd() {}
  nudge() {}
  async stop() {}
}

export interface Voice { id: string; name: string; gender: string; language: string }

/** Dutch voices from Google's library, Belgian ones first. */
export async function geminiVoices(): Promise<Voice[]> {
  const out: Voice[] = [];
  let page = "";
  for (let i = 0; i < 30; i++) {
    const res = await fetch(url(`voices?type=prebuilt&page_size=200${page ? `&page_token=${encodeURIComponent(page)}` : ""}`), { headers: headers(), signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new ProviderError("provider", `Google answered ${res.status}.`);
    const body = (await res.json()) as { voices?: any[]; next_page_token?: string; nextPageToken?: string };
    for (const v of body.voices ?? []) {
      const language = String(v.language_code ?? "");
      if (/^nl\b/i.test(language)) out.push({ id: String(v.display_name ?? v.id), name: String(v.display_name ?? v.id), gender: String(v.gender ?? ""), language });
    }
    page = body.next_page_token ?? body.nextPageToken ?? "";
    if (!page) break;
  }
  return out.sort((a, b) => Number(/BE/i.test(b.language)) - Number(/BE/i.test(a.language)) || a.name.localeCompare(b.name));
}
