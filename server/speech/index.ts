import { cloudSpeechReady, speakCloud, transcribeCloud } from "./cloud.ts";
import { localSpeechReady, speakLocal, transcribeLocal, transcribeLong, transcribeNative } from "./local.ts";
import type { Segment } from "../../shared/types.ts";

export class SpeechUnavailable extends Error {
  constructor() {
    super("No speech service is ready. Install the free speech models or add a Google or OpenAI key.");
  }
}

export const speechReady = () => localSpeechReady() || cloudSpeechReady();

/** Free local recognition first: in our tests it also kept learners' mistakes word for word. */
export async function transcribe(pcm16k: Int16Array): Promise<string> {
  if (localSpeechReady()) return transcribeLocal(pcm16k);
  if (cloudSpeechReady()) return transcribeCloud(pcm16k);
  throw new SpeechUnavailable();
}

/** A spoken exercise, where we know what to expect: the fast model settles most answers, the thorough one gives the rest a second hearing. */
export async function transcribeAnswer(pcm16k: Int16Array, isRight: (text: string) => boolean): Promise<string> {
  if (!localSpeechReady()) return transcribe(pcm16k);
  const quick = await transcribeNative(pcm16k);
  return isRight(quick) ? quick : (await transcribeLocal(pcm16k)) || quick;
}

const spoken = new Map<string, Int16Array>();

export async function speak(text: string, slow = false): Promise<Int16Array> {
  const key = `${slow}|${text}`;
  const hit = spoken.get(key);
  if (hit) return hit;
  let pcm: Int16Array;
  if (localSpeechReady()) pcm = await speakLocal(text, slow ? 0.8 : 0.95);
  else if (cloudSpeechReady()) pcm = await speakCloud(text, slow);
  else throw new SpeechUnavailable();
  spoken.set(key, pcm);
  if (spoken.size > 120) spoken.delete(spoken.keys().next().value!);
  return pcm;
}

/** Podcasts and videos. Without local models the audio is sent in four-minute pieces. */
export async function transcribeMedia(pcm16k: Int16Array, onProgress: (share: number) => void): Promise<Segment[]> {
  if (localSpeechReady()) {
    return transcribeLong(pcm16k, async (piece) => {
      const quick = await transcribeNative(piece);
      // The fast model knows many languages and now and then slips into another alphabet. The slower one only writes Dutch.
      return /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(quick) ? (await transcribeLocal(piece)) || quick : quick;
    }, onProgress);
  }
  if (!cloudSpeechReady()) throw new SpeechUnavailable();
  const step = 16000 * 240;
  const out: Segment[] = [];
  for (let at = 0; at < pcm16k.length; at += step) {
    const piece = pcm16k.subarray(at, at + step);
    const text = await transcribeCloud(piece);
    if (text) out.push({ start: at / 16000, end: (at + piece.length) / 16000, text });
    onProgress(Math.min(1, (at + step) / pcm16k.length));
  }
  return out;
}
