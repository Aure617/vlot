/** Paid speech services, used only when the free local models are not installed. */
import { apiKey, config } from "../config.ts";
import { readWav, resample, wav } from "./audio.ts";

export const cloudSpeechReady = () => Boolean(apiKey("gemini") || apiKey("openai"));

async function fail(res: Response, what: string): Promise<never> {
  const body = (await res.text().catch(() => "")).slice(0, 300);
  throw new Error(`${what} failed (${res.status}). ${body}`);
}

type Interaction = { steps?: { type: string; content?: { type: string; text?: string; data?: string }[] }[]; output_text?: string };
const contentOf = (r: Interaction, type: string) =>
  (r.steps ?? []).filter((s) => s.type === "model_output").flatMap((s) => s.content ?? []).filter((c) => c.type === type);

async function gemini(body: unknown): Promise<Interaction> {
  const res = await fetch(`${config.geminiUrl}/v1beta/interactions`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": apiKey("gemini") },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) await fail(res, "Google speech");
  return (await res.json()) as Interaction;
}

/** Asks for a literal transcript: a tidied one would hide the learner's mistakes. */
export async function transcribeCloud(pcm16k: Int16Array): Promise<string> {
  if (pcm16k.length < 1600) return "";
  const file = wav(pcm16k, 16000);
  if (apiKey("gemini")) {
    const r = await gemini({
      model: "gemini-transcribe-1",
      store: false,
      input: [{ type: "audio", data: file.toString("base64"), mime_type: "audio/wav" }],
      generation_config: { transcription_config: { language_codes: ["nl"], mode: { type: "verbatim" } } },
    });
    return (r.output_text ?? contentOf(r, "text").map((c) => c.text ?? "").join("")).trim();
  }
  const form = new FormData();
  form.set("model", "gpt-transcribe");
  form.set("language", "nl");
  form.set("prompt", "Letterlijke transcriptie van iemand die Nederlands leert. Behoud alle fouten en aarzelingen.");
  form.set("file", new Blob([new Uint8Array(file)], { type: "audio/wav" }), "speech.wav");
  const res = await fetch(`${config.openaiUrl}/v1/audio/transcriptions`, {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey("openai")}` },
    body: form,
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) await fail(res, "OpenAI transcription");
  return ((await res.json()) as { text: string }).text.trim();
}

export async function speakCloud(text: string, slow: boolean): Promise<Int16Array> {
  if (apiKey("gemini")) {
    const r = await gemini({
      model: "gemini-3.8-flash-lite-tts",
      store: false,
      input: [{ type: "user_input", content: [{ type: "text", text, annotations: [{ type: "speech_metadata", style: `natural Belgian Dutch (Flemish) accent${slow ? ", slow and clear" : ""}` }] }] }],
      response_format: { type: "audio" },
      generation_config: { speech_config: [{ voice: "Kore" }] },
    });
    const data = contentOf(r, "audio").at(-1)?.data;
    if (!data) throw new Error("Google returned no audio");
    const { pcm, sampleRate } = readWav(Buffer.from(data, "base64"));
    return resample(pcm, sampleRate, 24000);
  }
  const res = await fetch(`${config.openaiUrl}/v1/audio/speech`, {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey("openai")}`, "content-type": "application/json" },
    body: JSON.stringify({ model: "gpt-4o-mini-tts", voice: "marin", input: text, response_format: "wav", instructions: `Spreek Belgisch-Nederlands met een Vlaams accent.${slow ? " Spreek traag en duidelijk." : ""}` }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) await fail(res, "OpenAI speech");
  const { pcm, sampleRate } = readWav(Buffer.from(await res.arrayBuffer()));
  return resample(pcm, sampleRate, 24000);
}
