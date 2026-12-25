/** Installs the free local version: speech models from sherpa-onnx, and a language model through Ollama. */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmdirSync, rmSync } from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { config } from "./config.ts";
import { MODEL_FILES, type ModelFile } from "./speech/models.ts";
import { ollamaModels, pickLocalModel } from "./text/ollama.ts";
import type { Setup } from "../shared/types.ts";

type Report = (percent: number) => void;

async function sha256(file: string) {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash);
  return hash.digest("hex");
}

async function download(m: ModelFile, seen: (bytes: number) => void) {
  const dir = config.modelsDir;
  const part = path.join(dir, `${path.basename(m.url)}.part`);
  const res = await fetch(m.url);
  if (!res.ok || !res.body) throw new Error(`${m.label}: download failed (${res.status})`);
  const count = new Transform({
    transform(chunk, _encoding, done) {
      seen(chunk.length);
      done(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(res.body as never), count, createWriteStream(part));
  if ((await sha256(part)) !== m.sha256) {
    rmSync(part, { force: true });
    throw new Error(`${m.label}: the downloaded file does not match its checksum. Try again.`);
  }
  if (!m.archive) return renameSync(part, path.join(dir, m.ready));
  // Unpacked next door first, so an interruption never leaves half a model that looks installed.
  const fresh = mkdtempSync(path.join(dir, ".unpack-"));
  await promisify(execFile)("tar", ["-xjf", part, "-C", fresh]);
  for (const name of readdirSync(fresh)) renameSync(path.join(fresh, name), path.join(dir, name));
  rmdirSync(fresh);
  rmSync(part, { force: true });
}

export async function installSpeech(report: Report) {
  mkdirSync(config.modelsDir, { recursive: true });
  const todo = MODEL_FILES.filter((m) => !existsSync(path.join(config.modelsDir, m.ready)));
  const total = todo.reduce((n, m) => n + m.bytes, 0);
  let done = 0;
  for (const m of todo) await download(m, (bytes) => report(Math.min(99, Math.floor(((done += bytes) / total) * 100))));
}

/** Asks Ollama to fetch the best model that fits this computer. */
export async function installModel(report: Report): Promise<string> {
  const installed = await ollamaModels();
  if (!installed) throw new Error("Ollama is not running");
  const pick = pickLocalModel(installed);
  if (pick.installed) return pick.name;
  const res = await fetch(`${config.ollamaUrl}/api/pull`, { method: "POST", body: JSON.stringify({ model: pick.name }) });
  if (!res.ok || !res.body) throw new Error(`Ollama answered ${res.status}`);
  const text = new TextDecoder();
  let rest = "";
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    const lines = (rest + text.decode(chunk, { stream: true })).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines.filter(Boolean)) {
      const e = JSON.parse(line) as { error?: string; total?: number; completed?: number };
      if (e.error) throw new Error(e.error);
      if (e.total && e.total > 50e6) report(Math.floor(((e.completed ?? 0) / e.total) * 100));
    }
  }
  return pick.name;
}

let current: Setup | null = null;
export const setupState = () => current;

/** Started from Settings. Runs in the background; the page reads the progress from the status. */
export function startSetup(what: Setup["what"]) {
  if (current && !current.error && current.percent < 100) return;
  const mine: Setup = (current = { what, percent: 0, error: null });
  const report: Report = (percent) => {
    mine.percent = percent;
  };
  (what === "speech" ? installSpeech(report) : installModel(report)).then(
    () => {
      mine.percent = 100;
    },
    (e) => {
      console.error("Installation failed:", e);
      mine.error = e instanceof Error ? e.message : String(e);
    },
  );
}
