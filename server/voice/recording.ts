import { closeSync, existsSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { config } from "../config.ts";
import { bytesOf, pcmOf } from "../speech/audio.ts";
import { oldRecordings, updateSession } from "../db.ts";

const dir = path.join(config.dataDir, "recordings");
mkdirSync(dir, { recursive: true });

/** The learner's microphone, written straight to disk so a crash loses nothing. The partner is not recorded. */
export class Recording {
  readonly file: string;
  samples = 0;
  #fd: number;
  constructor(sessionId: number) {
    this.file = path.join(dir, `${sessionId}.pcm`);
    this.#fd = openSync(this.file, "w", 0o600);
  }
  get seconds() {
    return this.samples / 16000;
  }
  add(pcm: Int16Array) {
    writeSync(this.#fd, bytesOf(pcm));
    this.samples += pcm.length;
  }
  close() {
    closeSync(this.#fd);
  }
}

export function slice(file: string, from: number, to: number): Int16Array {
  if (!existsSync(file)) return new Int16Array(0);
  const bytes = readFileSync(file);
  const at = (s: number) => Math.max(0, Math.min(bytes.length, Math.floor(s * 16000) * 2));
  return pcmOf(bytes.subarray(at(from), at(to)));
}

export function deleteOldRecordings() {
  if (config.keepRecordingsDays <= 0) return;
  for (const { id, recording } of oldRecordings(new Date(Date.now() - config.keepRecordingsDays * 86_400_000).toISOString())) {
    rmSync(recording, { force: true });
    updateSession(id, { recording: null });
  }
}

/** Seconds of actual speech, without the thinking pauses. Works from loudness alone. */
export function speechSeconds(pcm: Int16Array): number {
  const frame = 320;
  const levels: number[] = [];
  for (let i = 0; i + frame <= pcm.length; i += frame) {
    let sum = 0;
    for (let j = i; j < i + frame; j++) sum += pcm[j]! * pcm[j]!;
    levels.push(Math.sqrt(sum / frame));
  }
  if (!levels.length) return 0;
  const sorted = [...levels].sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.1)]!;
  const loud = sorted[Math.floor(sorted.length * 0.95)]!;
  // Steady speech has no quiet parts to measure, so the noise estimate may not climb too close to the voice.
  const limit = Math.max(120, Math.min(floor * 2.5, loud * 0.25), loud * 0.08);
  let active = 0;
  let hang = 0;
  for (const l of levels) {
    if (l > limit) hang = 15;
    if (hang > 0) {
      active++;
      hang--;
    }
  }
  return (active * frame) / 16000;
}
