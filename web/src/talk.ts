/** The browser's side of a conversation. Hides whether audio goes through our server or straight to the provider. */
import { NUDGES, type Nudge } from "../../shared/nudges.ts";
import type { ClientMessage, EngineId, ServerMessage, TurnStyle } from "../../shared/types.ts";
import { Mic, Speaker } from "./audio.ts";

export type Phase = "connecting" | "yours" | "thinking" | "partner" | "ended";
export interface Caption { id: string; who: "you" | "partner"; text: string; final: boolean }

export interface TalkEvents {
  phase(p: Phase): void;
  ready(info: { engine: EngineId; turnStyle: TurnStyle; helpers: boolean; maxSeconds: number }): void;
  caption(c: Caption): void;
  word(cardId: number): void;
  warning(code: "time" | "budget"): void;
  error(code: string, message: string): void;
  ended(): void;
}

export class TalkClient {
  #events: TalkEvents;
  #socket!: WebSocket;
  #mic: Mic;
  #speaker = new Speaker();
  #style: TurnStyle = "tap";
  #sending = false;
  #serverState: "listening" | "thinking" | "speaking" = "thinking";
  #phase: Phase = "connecting";
  #direct: Direct | null = null;
  #over = false;
  muted = false;
  /** Loudness right now, for the drawing. */
  yourLevel = 0;

  /** `handsFree`: both sides may talk at once, so the microphone must filter the partner out. */
  constructor(events: TalkEvents, handsFree: boolean) {
    this.#events = events;
    this.#mic = new Mic((pcm, level) => this.#heard(pcm, level), handsFree);
    this.#speaker.onPlaying = (on) => this.#partnerPlaying(on);
  }

  get partnerLevel() {
    return this.#direct ? this.#direct.level() : this.#speaker.level;
  }

  /** Must be called from a click, so the browser allows sound. */
  async start(session: number) {
    // Safari only lets sound start inside the click, and may hold the promise until the microphone is open.
    void this.#speaker.resume();
    await this.#mic.open();
    void this.#speaker.resume();
    if (this.#over) return this.#mic.close();
    const url = new URL(`/api/talk?session=${session}`, location.href);
    url.protocol = url.protocol.replace("http", "ws");
    this.#socket = new WebSocket(url);
    this.#socket.binaryType = "arraybuffer";
    this.#socket.onmessage = ({ data }) => {
      if (typeof data === "string") return this.#message(JSON.parse(data));
      // Sound that was still on its way when he cut in must not start the partner again.
      if (this.#style === "tap" && this.#sending) return;
      this.#speaker.push(new Int16Array(data));
    };
    this.#socket.onclose = () => this.#finish();
    this.#socket.onerror = () => {
      if (this.#phase === "connecting") this.#events.error("offline", "");
    };
  }

  #tell(m: ClientMessage) {
    if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(m));
  }

  #setPhase(p: Phase) {
    if (this.#phase === p || this.#phase === "ended") return;
    this.#phase = p;
    this.#events.phase(p);
  }

  #heard(pcm: Int16Array, level: number) {
    const on = this.#sending && !this.muted;
    this.yourLevel = on ? level : 0;
    if (this.#socket?.readyState !== WebSocket.OPEN) return;
    // Hands-free keeps a steady stream, silence included, so the recording stays in time with the conversation.
    if (this.#sending) this.#socket.send(this.muted ? new Int16Array(pcm.length) : (pcm as Int16Array<ArrayBuffer>));
  }

  #message(m: ServerMessage) {
    switch (m.type) {
      case "ready":
        this.#style = m.turnStyle;
        this.#events.ready(m);
        if (m.turnStyle === "auto") this.#sending = true;
        this.#setPhase("thinking");
        if (m.transport === "webrtc") {
          this.#direct = new Direct(m.engine, this.#mic.stream, {
            offer: (sdp) => this.#tell({ type: "offer", sdp }),
            ready: () => this.#tell({ type: "provider_ready" }),
            caption: (c) => this.#tell({ type: "heard", ...c }),
            playing: (on) => this.#partnerPlaying(on),
            error: (code, message) => this.#events.error(code, message),
          });
          void this.#direct.connect();
        }
        break;
      case "answer":
        void this.#direct?.accept(m.sdp);
        break;
      case "state":
        this.#serverState = m.state;
        if (m.state === "thinking" && !this.#speaker.playing) this.#setPhase("thinking");
        if (m.state === "listening" && !this.#speaker.playing) this.#yourTurn();
        break;
      case "caption":
        this.#events.caption(m);
        break;
      case "interrupted":
        this.#speaker.stop();
        break;
      case "word":
        this.#events.word(m.cardId);
        break;
      case "warning":
        this.#events.warning(m.code);
        break;
      case "error":
        this.#events.error(m.code, m.message);
        break;
      case "ended":
        this.#finish();
        break;
    }
  }

  #partnerPlaying(on: boolean) {
    this.#tell({ type: "playing", on });
    if (on) this.#setPhase("partner");
    else if (this.#style === "auto" || this.#serverState === "listening") this.#yourTurn();
    else this.#setPhase("thinking");
  }

  #yourTurn() {
    if (this.#phase === "ended") return;
    if (this.#style === "tap" && !this.#sending) {
      this.#tell({ type: "turn_start" });
      this.#sending = true;
    }
    this.#setPhase("yours");
  }

  /** The big button: hand over the turn, or cut in while the partner is talking. */
  tap() {
    if (this.#style !== "tap") return;
    if (this.#phase === "yours") {
      this.#sending = false;
      this.yourLevel = 0;
      this.#serverState = "thinking";
      this.#tell({ type: "turn_end" });
      this.#setPhase("thinking");
    } else if (this.#phase === "partner") {
      this.#speaker.stop();
      this.#serverState = "listening";
      this.#yourTurn();
    }
  }

  help(what: Nudge) {
    // Whatever he had started saying is dropped: he is asking for help instead.
    if (this.#style === "tap" && this.#sending) {
      this.#sending = false;
      this.yourLevel = 0;
    }
    this.#speaker.stop();
    this.#serverState = "thinking";
    this.#setPhase("thinking");
    if (this.#direct) this.#direct.nudge(NUDGES[what]);
    else this.#tell({ type: "say", what });
  }

  end() {
    this.#direct?.close();
    this.#tell({ type: "end" });
    // The server normally closes the line. Do not wait for it forever.
    setTimeout(() => this.#finish(), 1500);
  }

  #finish() {
    if (this.#over) return;
    this.#over = true;
    this.#direct?.close();
    this.#mic.close();
    this.#speaker.close();
    this.#socket?.close();
    this.#setPhase("ended");
    this.#events.ended();
  }

  /** Leaves without waiting for anything, for example when the page is closed. */
  dispose() {
    if (this.#over) return;
    this.#over = true;
    this.#direct?.close();
    this.#mic.close();
    this.#speaker.close();
    this.#socket?.close();
  }
}

interface DirectEvents {
  offer(sdp: string): void;
  ready(): void;
  caption(c: Caption): void;
  playing(on: boolean): void;
  error(code: string, message: string): void;
}

/** Full-duplex engines: the microphone and the voice travel directly between the browser and the provider. */
class Direct {
  #engine: EngineId;
  #stream: MediaStream;
  #on: DirectEvents;
  #peer: RTCPeerConnection | null = null;
  #channel: RTCDataChannel | null = null;
  #audio = new Audio();
  #context = new AudioContext();
  #analyser = this.#context.createAnalyser();
  #samples = new Float32Array(1024);
  #timer: number;
  #lastLoud = 0;
  #playing = false;
  #closed = false;
  #texts = new Map<string, { who: "you" | "partner"; text: string }>();
  /** GPT-Live sends loose fragments. They are grouped by speaker and by pauses. */
  #group: Record<"you" | "partner", { id: string; text: string; end: number } | null> = { you: null, partner: null };
  #n = 0;

  constructor(engine: EngineId, stream: MediaStream, on: DirectEvents) {
    this.#engine = engine;
    this.#stream = stream;
    this.#on = on;
    this.#audio.autoplay = true;
    this.#analyser.fftSize = 1024;
    this.#timer = window.setInterval(() => {
      if (this.level() > 0.008) {
        this.#lastLoud = Date.now();
        if (!this.#playing) this.#on.playing((this.#playing = true));
      } else if (this.#playing && Date.now() - this.#lastLoud > 700) this.#on.playing((this.#playing = false));
    }, 80);
  }

  level() {
    this.#analyser.getFloatTimeDomainData(this.#samples);
    let sum = 0;
    for (const s of this.#samples) sum += s * s;
    return Math.sqrt(sum / this.#samples.length);
  }

  async connect() {
    this.#peer?.close();
    const peer = new RTCPeerConnection();
    this.#peer = peer;
    for (const track of this.#stream.getAudioTracks()) peer.addTrack(track, this.#stream);
    peer.ontrack = ({ track }) => {
      const remote = new MediaStream([track]);
      this.#audio.srcObject = remote;
      void this.#audio.play().catch(() => {});
      void this.#context.resume();
      this.#context.createMediaStreamSource(remote).connect(this.#analyser);
    };
    peer.onconnectionstatechange = () => {
      if (!this.#closed && this.#peer === peer && peer.connectionState === "failed") this.#on.error("network", "");
    };
    this.#channel = peer.createDataChannel(this.#engine === "gpt-live" ? "oai-events" : "events");
    this.#channel.onmessage = ({ data }) => {
      const parsed = JSON.parse(typeof data === "string" ? data : new TextDecoder().decode(data));
      for (const event of Array.isArray(parsed) ? parsed : [parsed]) this.#engine === "gpt-live" ? this.#openai(event) : this.#google(event);
    };
    await peer.setLocalDescription(await peer.createOffer());
    if (peer.iceGatheringState !== "complete") {
      await new Promise<void>((done) => {
        const timer = setTimeout(done, 3000);
        peer.onicegatheringstatechange = () => {
          if (peer.iceGatheringState === "complete") {
            clearTimeout(timer);
            done();
          }
        };
      });
    }
    if (!this.#closed) this.#on.offer(peer.localDescription!.sdp);
  }

  async accept(sdp: string) {
    try {
      await this.#peer?.setRemoteDescription({ type: "answer", sdp });
    } catch (e) {
      this.#on.error("provider", String(e));
    }
  }

  #send(event: unknown) {
    if (this.#channel?.readyState === "open") this.#channel.send(JSON.stringify(event));
  }

  #openai(event: any) {
    switch (event.type) {
      case "session.started":
        this.#on.ready();
        break;
      case "session.input_transcript.delta":
        this.#fragment("you", event);
        break;
      case "session.output_transcript.delta":
        this.#fragment("partner", event);
        break;
      case "session.delegation.created":
        // We run no helper behind the voice, so it is told to answer by itself.
        this.#send({ type: "session.thinking.append", delegation_id: event.delegation?.id ?? null, content: "Er is geen achterliggend systeem. Antwoord zelf, met wat je weet." });
        break;
      case "error":
        this.#on.error("provider", event.error?.message ?? "");
        break;
    }
  }

  #fragment(who: "you" | "partner", event: { delta: string; start_ms?: number; end_ms?: number }) {
    const other = who === "you" ? "partner" : "you";
    const start = event.start_ms ?? 0;
    let g = this.#group[who];
    if (g && start - g.end > 2500) {
      this.#on.caption({ id: g.id, who, text: g.text.trim(), final: true });
      g = null;
    }
    const o = this.#group[other];
    if (!g && o) {
      this.#on.caption({ id: o.id, who: other, text: o.text.trim(), final: true });
      this.#group[other] = null;
    }
    g ??= { id: `g${++this.#n}`, text: "", end: 0 };
    g.text += event.delta;
    g.end = event.end_ms ?? start;
    this.#group[who] = g;
    this.#on.caption({ id: g.id, who, text: g.text.trim(), final: false });
  }

  #google(event: any) {
    switch (event.event_type) {
      case "interaction.connected":
        this.#on.ready();
        break;
      case "output.transcript.start":
        this.#texts.set(event.transcript_id, { who: event.source === "user" ? "you" : "partner", text: "" });
        break;
      case "output.transcript.delta": {
        const t = this.#texts.get(event.transcript_id);
        if (!t || !event.text) break;
        const text = t.text + event.text;
        if (event.transcription_type !== "interim") t.text = text;
        this.#on.caption({ id: event.transcript_id, who: t.who, text: text.trim(), final: false });
        break;
      }
      case "output.transcript.stop": {
        const t = this.#texts.get(event.transcript_id);
        if (t?.text) this.#on.caption({ id: event.transcript_id, who: t.who, text: t.text.trim(), final: true });
        this.#texts.delete(event.transcript_id);
        break;
      }
      case "interaction.requires_reconnection":
        void this.connect();
        break;
      case "error":
        this.#on.error("provider", event.error?.message ?? "");
        break;
    }
  }

  nudge(text: string) {
    if (this.#engine === "gpt-live") this.#send({ type: "session.instructions.append", delegation_id: null, content: text });
  }

  close() {
    if (this.#closed) return;
    this.#closed = true;
    clearInterval(this.#timer);
    this.#send(this.#engine === "gpt-live" ? { type: "session.close" } : { event_type: "interaction.complete" });
    this.#audio.srcObject = null;
    const peer = this.#peer;
    // Leaves the provider a moment to close the books on its side.
    setTimeout(() => {
      peer?.close();
      void this.#context.close();
    }, 800);
  }
}
