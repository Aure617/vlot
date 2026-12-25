/**
 * Checks what is installed and tries each configured service once, for real.
 *   npm run check            free: looks at the setup only
 *   npm run check -- --live  also calls the services you have keys for (a few cents at most)
 */
import os from "node:os";
import { apiKey, KEY_NAMES } from "../server/config.ts";
import { settings } from "../server/db.ts";
import { lookup } from "../server/lesson/prepare.ts";
import { resample } from "../server/speech/audio.ts";
import { speakCloud, transcribeCloud } from "../server/speech/cloud.ts";
import { localSpeechReady, speakLocal, transcribeLocal } from "../server/speech/local.ts";
import { textModel } from "../server/text/llm.ts";
import { ollamaModels, pickLocalModel } from "../server/text/ollama.ts";
import { engines, type Host } from "../server/voice/engine.ts";
import { GeminiLive, geminiVoices } from "../server/voice/gemini.ts";

const live = process.argv.includes("--live");
const line = (ok: boolean | null, what: string, more = "") => console.log(`${ok === null ? "–" : ok ? "✔" : "✖"} ${what}${more ? `: ${more}` : ""}`);
let bad = 0;
async function attempt(what: string, work: () => Promise<string>) {
  const start = Date.now();
  try {
    line(true, what, `${await work()} (${((Date.now() - start) / 1000).toFixed(1)} s)`);
  } catch (e) {
    bad++;
    line(false, what, e instanceof Error ? e.message : String(e));
  }
}

/** Greets, listens to one sentence with a mistake, and answers. */
async function talkToGoogle(): Promise<string> {
  const voice = localSpeechReady() ? await speakLocal(sentence, 0.95) : await speakCloud(sentence, false);
  const question = resample(voice, 24000, 16000);
  let samples = 0;
  let cost = 0;
  const said: string[] = [];
  let listening: () => void = () => {};
  let broken: (e: Error) => void = () => {};
  const host: Host = {
    speak: (pcm) => { samples += pcm.length; },
    caption: (who, text, final) => { if (final) said.push(`${who}: ${text}`); },
    state: (s) => { if (s === "listening") listening(); },
    interrupted: () => {},
    spent: (usd) => { cost += usd; },
    fail: (_code, message) => broken(new Error(message)),
  };
  const turn = () => new Promise<void>((ok, no) => {
    const timer = setTimeout(() => no(new Error("no answer within 30 seconds")), 30_000);
    listening = () => { clearTimeout(timer); ok(); };
    broken = (e) => { clearTimeout(timer); no(e); };
  });
  const engine = new GeminiLive({
    turnStyle: "tap", patience: 2, slow: false, voice: settings().geminiVoice,
    prompt: "Je bent Nathalie uit Gent. Spreek Belgisch-Nederlands. Begroet de gesprekspartner en stel één korte vraag. Reageer daarna kort op wat je hoort. Spreek rustig, vriendelijk en natuurlijk, zoals met een vriend aan tafel.",
  }, host);
  const greeting = turn();
  await engine.start();
  await greeting;
  const answer = turn();
  engine.turnStart();
  for (let i = 0; i < question.length; i += 1600) {
    engine.audio(question.slice(i, i + 1600));
    await new Promise((r) => setTimeout(r, 100));
  }
  engine.turnEnd();
  await answer;
  await engine.stop();
  if (!samples) throw new Error("no sound came back");
  return `${(samples / 24000).toFixed(1)} s of speech, about $${cost.toFixed(4)}\n    ${said.join("\n    ")}`;
}

const sentence = "Gisteren ik heb een artikel gelezen over de treinen.";

console.log("\nSetup");
line(Number(process.versions.node.split(".")[0]) >= 24, "Node", process.versions.node);
line(true, "Computer", `${os.cpus()[0]?.model ?? os.arch()}, ${Math.round(os.totalmem() / 2 ** 30)} GB of memory`);
line(localSpeechReady() || null, "Local speech", localSpeechReady() ? "installed" : "not installed (npm run setup:local)");
const installed = await ollamaModels();
const pick = pickLocalModel(installed ?? []);
line(installed === null ? null : pick.installed, "Ollama", installed === null ? "not running" : pick.installed ? pick.name : `running, but ${pick.name} is missing (npm run setup:local)`);
for (const k of KEY_NAMES) line(apiKey(k) ? true : null, `Key for ${k}`, apiKey(k) ? "set" : "not set");
const text = await textModel();
line(Boolean(text), "Lessons and corrections", text?.label ?? "no model available");
for (const e of await engines()) line(e.ready || null, `Voice ${e.id}`, e.ready ? "ready" : `needs ${e.missing}`);

if (localSpeechReady()) {
  console.log("\nLocal speech");
  await attempt("Speak, then listen", async () => `heard "${await transcribeLocal(resample(await speakLocal(sentence, 0.95), 24000, 16000))}"`);
}
if (!live) {
  console.log("\nTo try the online services too: npm run check -- --live\n");
} else {
  console.log("\nServices");
  if (text) {
    await attempt(text.label, async () => `le syndicat = ${(await lookup("le syndicat", "", "to-dutch")).term}`);
  }
  if (apiKey("gemini") || apiKey("openai")) {
    await attempt("Online speech", async () => `heard "${await transcribeCloud(resample(await speakCloud(sentence, false), 24000, 16000))}"`);
  }
  if (apiKey("gemini")) {
    await attempt("Google voices", async () => {
      const v = await geminiVoices();
      return `${v.length} Dutch voices: ${v.slice(0, 8).map((x) => `${x.name} (${x.language})`).join(", ")}`;
    });
    await attempt("Google Live conversation", talkToGoogle);
  }
  if (apiKey("openai")) line(null, "GPT-Live runs in the browser. Choose it in Settings and start a conversation");
  console.log(bad ? `\n${bad} check(s) failed.\n` : "\nEverything works.\n");
}
process.exit(bad ? 1 : 0);
