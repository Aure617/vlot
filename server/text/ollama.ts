import os from "node:os";
import { config } from "../config.ts";

export interface LocalModel {
  name: string;
  size: string;
  /** Smallest amount of memory (GB) on which it runs comfortably next to a browser. */
  minRam: number;
}

/**
 * Ordered by how well they score in Dutch on EuroEval (December 2026), best first.
 * The app takes the best one that fits in memory.
 */
export const LOCAL_MODELS: LocalModel[] = [
  { name: "gemma4:26b", size: "about 17 GB", minRam: 32 },
  { name: "gemma4:12b", size: "about 8 GB", minRam: 24 },
  { name: "gemma4:e4b", size: "about 7 GB", minRam: 12 },
  { name: "gemma4:e2b", size: "about 5 GB", minRam: 8 },
];

/** Names of installed models, or null when Ollama is not running. */
export async function ollamaModels(): Promise<string[] | null> {
  try {
    const res = await fetch(`${config.ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) return null;
    const body = (await res.json()) as { models?: { name: string }[] };
    return (body.models ?? []).map((m) => m.name);
  } catch {
    return null;
  }
}

export function pickLocalModel(installed: string[], ramGb = Math.round(os.totalmem() / 2 ** 30)) {
  if (config.localModel) {
    return { name: config.localModel, size: "", installed: installed.includes(config.localModel) };
  }
  const fits = LOCAL_MODELS.filter((m) => m.minRam <= ramGb);
  const candidates = fits.length ? fits : [LOCAL_MODELS.at(-1)!];
  const have = candidates.find((m) => installed.includes(m.name));
  const best = have ?? candidates[0]!;
  return { name: best.name, size: best.size, installed: Boolean(have) };
}
