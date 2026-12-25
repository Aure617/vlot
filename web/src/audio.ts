/** Microphone and speaker, shared by the conversation and the spoken exercises. */

export class MicError extends Error {
  code: "mic-denied" | "mic-missing" | "mic-insecure";
  constructor(code: "mic-denied" | "mic-missing" | "mic-insecure") {
    super(code);
    this.code = code;
  }
}

export class Mic {
  stream!: MediaStream;
  #context!: AudioContext;
  #node!: AudioWorkletNode;
  #on: (pcm: Int16Array, level: number) => void;

  #handsFree: boolean;

  constructor(on: (pcm: Int16Array, level: number) => void, handsFree = false) {
    this.#on = on;
    this.#handsFree = handsFree;
  }

  async open() {
    if (!navigator.mediaDevices?.getUserMedia) throw new MicError("mic-insecure");
    try {
      // Noise filters also remove consonants, which recognition needs. Echo only matters when both can talk at once.
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: this.#handsFree, noiseSuppression: false, autoGainControl: true, channelCount: 1 } });
    } catch (e) {
      throw new MicError((e as DOMException).name === "NotAllowedError" ? "mic-denied" : "mic-missing");
    }
    this.#context = new AudioContext();
    await this.#context.resume();
    await this.#context.audioWorklet.addModule("/mic-worklet.js");
    this.#node = new AudioWorkletNode(this.#context, "mic", { numberOfOutputs: 1 });
    this.#node.port.onmessage = ({ data }) => this.#on(new Int16Array(data.pcm), data.level);
    // Some browsers only run a node that is connected to the output, so it goes there silently.
    const silent = this.#context.createGain();
    silent.gain.value = 0;
    this.#context.createMediaStreamSource(this.stream).connect(this.#node).connect(silent).connect(this.#context.destination);
  }

  close() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.#node?.port.close();
    if (this.#context && this.#context.state !== "closed") void this.#context.close();
  }
}

/** Plays the partner's voice as it arrives, without gaps. */
export class Speaker {
  #context = new AudioContext({ sampleRate: 24000 });
  #sources = new Set<AudioBufferSourceNode>();
  #at = 0;
  #levels: { at: number; level: number }[] = [];
  #idle: number | undefined;
  onPlaying: (on: boolean) => void = () => {};
  playing = false;

  resume() {
    return this.#context.resume();
  }

  push(pcm: Int16Array) {
    if (!pcm.length) return;
    const buffer = this.#context.createBuffer(1, pcm.length, 24000);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) channel[i] = pcm[i]! / 32768;
    const source = this.#context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.#context.destination);
    const start = Math.max(this.#at, this.#context.currentTime + 0.04);
    source.start(start);
    this.#at = start + buffer.duration;
    for (let i = 0; i < pcm.length; i += 2400) {
      let sum = 0;
      const end = Math.min(pcm.length, i + 2400);
      for (let j = i; j < end; j++) sum += (pcm[j]! / 32768) ** 2;
      this.#levels.push({ at: start + i / 24000, level: Math.sqrt(sum / (end - i)) });
    }
    this.#sources.add(source);
    clearTimeout(this.#idle);
    if (!this.playing) {
      this.playing = true;
      this.onPlaying(true);
    }
    source.onended = () => {
      this.#sources.delete(source);
      if (!this.#sources.size) this.#settle(180);
    };
  }

  #settle(ms: number) {
    clearTimeout(this.#idle);
    this.#idle = window.setTimeout(() => {
      if (this.#sources.size || !this.playing) return;
      this.playing = false;
      this.onPlaying(false);
    }, ms);
  }

  get level() {
    const now = this.#context.currentTime;
    while (this.#levels.length > 1 && this.#levels[1]!.at <= now) this.#levels.shift();
    const first = this.#levels[0];
    return this.playing && first && first.at <= now && now - first.at < 0.2 ? first.level : 0;
  }

  stop() {
    for (const s of this.#sources) {
      s.onended = null;
      s.stop();
    }
    this.#sources.clear();
    this.#levels = [];
    this.#at = 0;
    this.#settle(0);
  }

  close() {
    this.stop();
    void this.#context.close();
  }
}

/** Records one spoken answer. Stops by itself after a pause, or when `stop` is called. The first `onLevel` means the microphone is open. */
export function recordAnswer(onLevel: (level: number) => void, pauseMs = 1300, maxMs = 15_000): { done: Promise<Int16Array>; stop: () => void; cancel: () => void } {
  const chunks: Int16Array[] = [];
  let finish!: (pcm: Int16Array) => void;
  let fail!: (e: unknown) => void;
  let over = false;
  let quiet = 0;
  let spoke = false;
  let noise = 0.004;
  const done = new Promise<Int16Array>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  const stop = () => {
    if (over) return;
    over = true;
    mic.close();
    const pcm = new Int16Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of chunks) {
      pcm.set(c, at);
      at += c.length;
    }
    finish(pcm);
  };
  const mic = new Mic((pcm, level) => {
    if (over) return;
    chunks.push(pcm);
    onLevel(level);
    if (chunks.length <= 3) noise = Math.min(0.02, Math.max(0.002, level));
    const loud = level > Math.max(0.012, noise * 3);
    if (loud) {
      spoke = true;
      quiet = 0;
    } else quiet += 100;
    if ((spoke && quiet >= pauseMs) || chunks.length * 100 >= maxMs) stop();
  });
  mic.open().then(() => over && mic.close(), (e) => {
    over = true;
    fail(e);
  });
  return { done, stop, cancel: () => { over = true; mic.close(); finish(new Int16Array(0)); } };
}
