import type { Nudge } from "../../shared/nudges.ts";
import type { EngineId, EngineStatus, TurnStyle } from "../../shared/types.ts";
import { apiKey } from "../config.ts";
import { localSpeechReady } from "../speech/local.ts";
import { textModel } from "../text/llm.ts";

/** What a conversation engine can tell the session. */
export interface Host {
  speak(pcm24k: Int16Array): void;
  caption(who: "you" | "partner", text: string, final: boolean, id?: string): void;
  state(state: "listening" | "thinking" | "speaking"): void;
  interrupted(): void;
  spent(usd: number): void;
  fail(code: string, message: string): void;
}

export interface Engine {
  start(): Promise<void>;
  /** Microphone audio, 16 kHz. */
  audio(pcm: Int16Array): void;
  turnStart(): void;
  turnEnd(): void;
  nudge(what: Nudge): void;
  /** Duplex engines answer the browser's connection offer. */
  offer?(sdp: string): Promise<string>;
  stop(): Promise<void>;
}

export interface EngineOptions { prompt: string; turnStyle: TurnStyle; patience: number; slow: boolean; voice: string }

/** Dollars per minute of conversation, from the providers' price pages on 25 December 2026. */
export const PRICE = {
  geminiHeard: 0.005, geminiSpoken: 0.018,
  perMinute: { "gemini-live": 0.013, "gemini-duplex": 0.09, "gpt-live": 0.05, local: 0 } satisfies Record<EngineId, number>,
};

export async function engines(): Promise<EngineStatus[]> {
  const text = await textModel();
  const gemini = Boolean(apiKey("gemini"));
  const openai = Boolean(apiKey("openai"));
  const speech = localSpeechReady();
  // Every engine needs a text model too: it writes the lesson and the corrections.
  const status = (id: EngineId, key: boolean, missing: EngineStatus["missing"], o: Pick<EngineStatus, "free" | "duplex" | "tapToTalk">): EngineStatus => ({
    id, ready: key && Boolean(text), missing: !key ? missing : !text ? "text-model" : null, pricePerMinute: PRICE.perMinute[id], ...o,
  });
  return [
    status("gemini-live", gemini, "gemini-key", { free: false, duplex: false, tapToTalk: true }),
    status("gpt-live", openai, "openai-key", { free: false, duplex: true, tapToTalk: false }),
    status("gemini-duplex", gemini, "gemini-key", { free: false, duplex: true, tapToTalk: false }),
    status("local", speech, "speech-models", { free: true, duplex: false, tapToTalk: true }),
  ];
}
