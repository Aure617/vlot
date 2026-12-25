/** Prepares a laptop microphone's sound for recognition, and tidies what recognition returns. */

const RATE = 16000;
const FRAME = 320;

/** Removes the rumble of desks, fans and handling, which can be far louder than a quiet voice. */
function cutRumble(x: Float32Array, hz = 90): Float32Array {
  const w = (2 * Math.PI * hz) / RATE;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / Math.SQRT2;
  const a0 = 1 + alpha;
  const b = (1 + cos) / 2;
  let from = x;
  for (let pass = 0; pass < 2; pass++) {
    const out = new Float32Array(from.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < from.length; i++) {
      const v = (b * from[i]! - 2 * b * x1 + b * x2 + 2 * cos * y1 - (1 - alpha) * y2) / a0;
      x2 = x1;
      x1 = from[i]!;
      y2 = y1;
      y1 = v;
      out[i] = v;
    }
    from = out;
  }
  return from;
}

export function loudness(x: Float32Array): number[] {
  const out: number[] = [];
  for (let i = 0; i + FRAME <= x.length; i += FRAME) {
    let sum = 0;
    for (let j = i; j < i + FRAME; j++) sum += x[j]! * x[j]!;
    out.push(Math.sqrt(sum / FRAME));
  }
  return out;
}

/** Brings the voice to a normal volume. The gain is capped, so an empty room stays quiet. */
export function clean(pcm: Int16Array): Float32Array {
  const x = cutRumble(Float32Array.from(pcm, (v) => v / 32768));
  const levels = loudness(x).sort((a, b) => a - b);
  const voice = levels[Math.floor(levels.length * 0.9)] ?? 0;
  const gain = voice > 0 ? Math.min(12, Math.max(1, 0.12 / voice)) : 1;
  return gain === 1 ? x : x.map((v) => Math.max(-1, Math.min(1, v * gain)));
}

/** Whisper hears 30 seconds at a time, so longer turns are cut at their quietest moment. */
export function pieces(x: Float32Array, max = 28): Float32Array[] {
  const out: Float32Array[] = [];
  let rest = x;
  while (rest.length > max * RATE) {
    const levels = loudness(rest.subarray(0, max * RATE));
    const window = 15;
    let best = levels.length;
    let quietest = Infinity;
    for (let i = Math.floor(levels.length * 0.55); i + window <= levels.length; i++) {
      let sum = 0;
      for (let j = i; j < i + window; j++) sum += levels[j]!;
      if (sum < quietest) {
        quietest = sum;
        best = i + Math.floor(window / 2);
      }
    }
    out.push(rest.subarray(0, best * FRAME));
    rest = rest.subarray(best * FRAME);
  }
  out.push(rest);
  return out;
}

/** Whisper repeats itself on short clips unless some silence follows them. */
export function padded(x: Float32Array, seconds = 12): Float32Array {
  if (x.length >= seconds * RATE) return x;
  const out = new Float32Array(seconds * RATE);
  out.set(x);
  return out;
}

/** Whisper writes "***" or "..." for silence, and sometimes starts the sentence over at the end. */
export function tidy(text: string): string {
  let t = text.replace(/\*+|♪+/g, " ").replace(/(?:\s*(?:\.{2,}|…))+/g, "…").replace(/\s+/g, " ").trim().replace(/^…\s*/, "");
  if (!/\p{L}/u.test(t)) return "";
  const again = /^([\s\S]+[.!?])\s+([^.!?…]+)$/.exec(t);
  if (again && again[1]!.toLowerCase().startsWith(again[2]!.trim().toLowerCase())) t = again[1]!;
  return t;
}
