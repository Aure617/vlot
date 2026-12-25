/** Speech recognition, Flemish voice and pause detection running on this machine. */
import { existsSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { config } from "../config.ts";
import { MODEL_FILES, modelPaths } from "./models.ts";
import { resample, toFloat, toInt16 } from "./audio.ts";
import { clean, padded, pieces, tidy } from "./clean.ts";

type Recognizer = {
  createStream(): { acceptWaveform(a: { sampleRate: number; samples: Float32Array }): void };
  decodeAsync(stream: unknown): Promise<{ text: string }>;
};
type Synth = {
  sampleRate: number;
  generateAsync(o: { text: string; sid: number; speed: number; enableExternalBuffer: boolean }): Promise<{ samples: Float32Array; sampleRate: number }>;
};
export type Vad = {
  acceptWaveform(samples: Float32Array): void;
  isDetected(): boolean;
  isEmpty(): boolean;
  front(external?: boolean): { samples: Float32Array; start: number };
  pop(): void;
  flush(): void;
  reset(): void;
};

const require = createRequire(import.meta.url);
let lib: any;
const sherpa = () => (lib ??= require("sherpa-onnx-node"));

export function localSpeechReady(): boolean {
  return MODEL_FILES.every((m) => existsSync(path.join(config.modelsDir, m.ready)));
}

let learner: Promise<Recognizer> | null = null;
let native: Promise<Recognizer> | null = null;
let synth: Promise<Synth> | null = null;

function once<T>(current: Promise<T> | null, make: () => Promise<T>, forget: () => void): Promise<T> {
  if (current) return current;
  const p = make();
  p.catch(forget);
  return p;
}

/** Slower, but its language can be fixed. A model that guesses writes a foreign accent down as English or French. */
const getLearner = () =>
  (learner = once(learner, async () => {
    const p = modelPaths(config.modelsDir).learner;
    return sherpa().OfflineRecognizer.createAsync({
      featConfig: { sampleRate: 16000, featureDim: 128 },
      modelConfig: {
        whisper: { encoder: p.encoder, decoder: p.decoder, language: "nl", task: "transcribe", tailPaddings: 300 },
        tokens: p.tokens, numThreads: 4, provider: "cpu", debug: 0,
      },
    });
  }, () => (learner = null)));

/** Twenty times faster, for podcasts and for single words. Loaded the first time it is needed. */
const getNative = () =>
  (native = once(native, async () => {
    const p = modelPaths(config.modelsDir).native;
    return sherpa().OfflineRecognizer.createAsync({
      featConfig: { sampleRate: 16000, featureDim: 80 },
      modelConfig: {
        transducer: { encoder: p.encoder, decoder: p.decoder, joiner: p.joiner },
        tokens: p.tokens, modelType: "nemo_transducer", numThreads: 4, provider: "cpu", debug: 0,
      },
    });
  }, () => (native = null)));

const getSynth = () =>
  (synth = once(synth, async () => {
    const p = modelPaths(config.modelsDir).tts;
    return sherpa().OfflineTts.createAsync({
      model: { vits: { model: p.model, tokens: p.tokens, dataDir: p.dataDir }, numThreads: 3, provider: "cpu", debug: 0 },
      maxNumSentences: 1,
    });
  }, () => (synth = null)));

/** Loads what a conversation needs ahead of time, so the first sentence does not have to wait. */
export async function warmUp() {
  await Promise.all([getLearner(), getSynth()]);
}

// The native engine is not re-entrant, so recognition and speech each run one job at a time.
function queue() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(job: () => Promise<T>): Promise<T> => {
    const next = tail.then(job, job);
    tail = next.catch(() => {});
    return next;
  };
}
const hearing = queue();
const speaking = queue();

async function decode(rec: Recognizer, samples: Float32Array): Promise<string> {
  const stream = rec.createStream();
  stream.acceptWaveform({ sampleRate: 16000, samples });
  return (await rec.decodeAsync(stream)).text.trim();
}

/** What the learner said, always written as Dutch. */
export function transcribeLocal(pcm16k: Int16Array): Promise<string> {
  return hearing(async () => {
    if (pcm16k.length < 1600) return "";
    const rec = await getLearner();
    const heard: string[] = [];
    for (const piece of pieces(clean(pcm16k))) heard.push(tidy(await decode(rec, padded(piece))));
    return heard.filter(Boolean).join(" ");
  });
}

/** Fluent Dutch: podcasts, videos and well-pronounced single words. */
export function transcribeNative(pcm16k: Int16Array): Promise<string> {
  return hearing(async () => (pcm16k.length < 1600 ? "" : decode(await getNative(), toFloat(pcm16k))));
}

/** Returns 24 kHz audio, the rate used everywhere the partner's voice is played. */
export function speakLocal(text: string, speed = 1): Promise<Int16Array> {
  return speaking(async () => {
    const tts = await getSynth();
    const out = await tts.generateAsync({ text, sid: 0, speed, enableExternalBuffer: false });
    return resample(toInt16(out.samples), out.sampleRate, 24000);
  });
}

export const VAD_WINDOW = 512;

/** `threshold`: 0.5 suits clear speech. A learner talking softly at a laptop needs a lower one. */
export function createVad(silenceSeconds: number, maxSeconds: number, threshold = 0.5): Vad {
  return new (sherpa().Vad)(
    {
      sileroVad: {
        model: modelPaths(config.modelsDir).vad,
        threshold, minSpeechDuration: 0.25, minSilenceDuration: silenceSeconds,
        maxSpeechDuration: maxSeconds, windowSize: VAD_WINDOW,
      },
      sampleRate: 16000, numThreads: 1, provider: "cpu", debug: 0,
    },
    maxSeconds + 10,
  );
}

/** Splits a long recording at pauses, so recognition stays accurate and gives us timings. */
export async function transcribeLong(
  pcm16k: Int16Array,
  hear: (pcm: Int16Array) => Promise<string>,
  onProgress: (share: number) => void = () => {},
  threshold = 0.5,
): Promise<{ start: number; end: number; text: string }[]> {
  const vad = createVad(0.35, 18, threshold);
  const out: { start: number; end: number; text: string }[] = [];
  const drain = async () => {
    while (!vad.isEmpty()) {
      const seg = vad.front(false);
      vad.pop();
      const text = await hear(toInt16(seg.samples));
      const start = seg.start / 16000;
      if (text) out.push({ start, end: start + seg.samples.length / 16000, text });
    }
  };
  for (let i = 0; i + VAD_WINDOW <= pcm16k.length; i += VAD_WINDOW) {
    vad.acceptWaveform(toFloat(pcm16k.subarray(i, i + VAD_WINDOW)));
    if (!vad.isEmpty()) {
      await drain();
      onProgress(i / pcm16k.length);
    }
  }
  vad.flush();
  await drain();
  onProgress(1);
  return out;
}
