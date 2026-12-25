/** Small helpers for 16-bit mono audio. */

export function resample(input: Int16Array, from: number, to: number): Int16Array {
  if (from === to || input.length === 0) return input;
  const ratio = from / to;
  const length = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(length);
  for (let i = 0; i < length; i++) {
    const pos = i * ratio;
    const left = Math.floor(pos);
    if (ratio > 1) {
      // Averaging the skipped samples keeps high frequencies from folding back as noise.
      const end = Math.min(input.length, Math.floor(pos + ratio));
      let sum = 0;
      let n = 0;
      for (let j = left; j < Math.max(end, left + 1); j++) {
        sum += input[Math.min(j, input.length - 1)]!;
        n++;
      }
      out[i] = Math.round(sum / n);
    } else {
      const a = input[left]!;
      const b = input[Math.min(left + 1, input.length - 1)]!;
      out[i] = Math.round(a + (b - a) * (pos - left));
    }
  }
  return out;
}

export function toFloat(pcm: Int16Array): Float32Array {
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = pcm[i]! / 32768;
  return out;
}

export function toInt16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    out[i] = s < 0 ? s * 32768 : s * 32767;
  }
  return out;
}

export const bytesOf = (pcm: Int16Array) => Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);

/** Copies, so the result is always aligned and never changes under our feet. */
export function pcmOf(bytes: Uint8Array): Int16Array {
  const even = bytes.byteLength - (bytes.byteLength % 2);
  const copy = new Uint8Array(even);
  copy.set(bytes.subarray(0, even));
  return new Int16Array(copy.buffer);
}

export function wav(pcm: Int16Array, sampleRate: number): Buffer {
  const header = Buffer.alloc(44);
  const size = pcm.byteLength;
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + size, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(size, 40);
  return Buffer.concat([header, bytesOf(pcm)]);
}

export function readWav(file: Buffer): { pcm: Int16Array; sampleRate: number } {
  if (file.toString("latin1", 0, 4) !== "RIFF") throw new Error("Not a WAV file");
  let at = 12;
  let sampleRate = 16000;
  let channels = 1;
  while (at + 8 <= file.length) {
    const id = file.toString("latin1", at, at + 4);
    const size = file.readUInt32LE(at + 4);
    if (id === "fmt ") {
      channels = file.readUInt16LE(at + 10);
      sampleRate = file.readUInt32LE(at + 12);
    }
    if (id === "data") {
      const pcm = pcmOf(file.subarray(at + 8, Math.min(file.length, at + 8 + size)));
      if (channels === 1) return { pcm, sampleRate };
      const mono = new Int16Array(Math.floor(pcm.length / channels));
      for (let i = 0; i < mono.length; i++) mono[i] = pcm[i * channels]!;
      return { pcm: mono, sampleRate };
    }
    at += 8 + size + (size % 2);
  }
  throw new Error("The WAV file has no audio");
}
