/** Turns podcast and video files into text the lesson can use. */
import { execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { config } from "../config.ts";
import { get, ImportError } from "./net.ts";
import { readWav } from "../speech/audio.ts";

const run = promisify(execFile);
export const mediaDir = path.join(config.dataDir, "media");
await mkdir(mediaDir, { recursive: true });

export const MAX_MEDIA_BYTES = 600_000_000;
export const MAX_MEDIA_SECONDS = 2 * 3600;

export const mediaType = (name: string) =>
  ({ ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".aac": "audio/aac", ".wav": "audio/wav", ".ogg": "audio/ogg", ".opus": "audio/ogg", ".flac": "audio/flac", ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm" })[path.extname(name).toLowerCase()] ?? null;

async function has(tool: string) {
  try {
    await run(tool, tool === "afconvert" ? ["-h"] : ["-version"]);
    return true;
  } catch (e: any) {
    return e?.code !== "ENOENT";
  }
}

/** Decodes to 16 kHz mono with ffmpeg, or with the converter built into macOS. */
export async function decode(file: string): Promise<Int16Array> {
  const out = `${file}.16k.wav`;
  try {
    if (await has("ffmpeg")) await run("ffmpeg", ["-y", "-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", "16000", "-t", String(MAX_MEDIA_SECONDS), "-c:a", "pcm_s16le", "-f", "wav", out]);
    else if (process.platform === "darwin") await run("afconvert", ["-f", "WAVE", "-d", "LEI16@16000", "-c", "1", file, out]);
    else throw new ImportError("no-decoder");
    const { pcm } = readWav(await readFile(out));
    return pcm.subarray(0, MAX_MEDIA_SECONDS * 16000);
  } catch (e) {
    if (e instanceof ImportError) throw e;
    throw new ImportError("bad-audio");
  } finally {
    await rm(out, { force: true });
  }
}

export async function saveStream(body: AsyncIterable<Uint8Array>, name: string): Promise<string> {
  const file = path.join(mediaDir, name);
  const out = createWriteStream(file);
  let size = 0;
  try {
    for await (const chunk of body) {
      size += chunk.length;
      if (size > MAX_MEDIA_BYTES) throw new ImportError("too-big");
      if (!out.write(chunk)) await new Promise((r) => out.once("drain", r));
    }
    await new Promise<void>((resolve, reject) => out.end((e?: Error | null) => (e ? reject(e) : resolve())));
    if ((await stat(file)).size === 0) throw new ImportError("bad-audio");
    return file;
  } catch (e) {
    out.destroy();
    await rm(file, { force: true });
    throw e;
  }
}

export async function download(link: string, id: number): Promise<{ file: string; type: string }> {
  const { res, url } = await get(link, "audio/*, video/*, */*", 20 * 60_000);
  const header = (res.headers.get("content-type") ?? "").split(";")[0]!.trim();
  const type = mediaType(new URL(url).pathname) ?? (/^(audio|video)\//.test(header) ? header : null);
  if (!type) throw new ImportError("bad-audio");
  const ext = path.extname(new URL(url).pathname).toLowerCase() || (type.includes("mpeg") ? ".mp3" : ".m4a");
  const file = await saveStream(res.body as unknown as AsyncIterable<Uint8Array>, `${id}${/^\.\w{2,4}$/.test(ext) ? ext : ".mp3"}`);
  return { file, type };
}
