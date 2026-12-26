/**
 * Gets the words of a YouTube video. YouTube has no official way to do this, so the app uses yt-dlp,
 * a free tool whose authors update it whenever YouTube changes. It is downloaded the first time a video is added.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { config } from "../config.ts";
import { countWords } from "../db.ts";
import { speechReady, transcribeMedia } from "../speech/index.ts";
import { localSpeechReady } from "../speech/local.ts";
import { decode, MAX_MEDIA_BYTES, MAX_MEDIA_SECONDS } from "./media.ts";
import { ImportError } from "./net.ts";
import type { Segment } from "../../shared/types.ts";

const exec = promisify(execFile);
const HOUR = 3600_000;

/* ---- The tool ---- */

const tool = path.join(config.dataDir, "tools", "yt-dlp");
const release = process.platform === "darwin" ? "yt-dlp_macos" : process.platform === "linux" ? (process.arch === "arm64" ? "yt-dlp_linux_aarch64" : "yt-dlp_linux") : null;
const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

/** Fetches the newest version, unless it is the one already here. Returns whether something changed. */
async function update(): Promise<boolean> {
  if (!release) throw new ImportError("yt-failed");
  const from = async (name: string) => {
    const res = await fetch(`${config.ytDlpUrl}/${name}`, { signal: AbortSignal.timeout(5 * 60_000) });
    if (!res.ok) throw new Error(`${name}: ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  };
  const sums = new TextDecoder().decode(await from("SHA2-256SUMS"));
  const wanted = sums.split("\n").map((l) => l.trim().split(/\s+/)).find(([, name]) => name === release)?.[0];
  if (!wanted) throw new Error(`${release} is not in the list of checksums`);
  if (existsSync(tool) && sha256(await readFile(tool)) === wanted) {
    await utimes(tool, new Date(), new Date());
    return false;
  }
  const file = await from(release);
  if (sha256(file) !== wanted) throw new Error(`${release} does not match its checksum`);
  await mkdir(path.dirname(tool), { recursive: true });
  await writeFile(`${tool}.part`, file);
  await chmod(`${tool}.part`, 0o755);
  await rename(`${tool}.part`, tool);
  return true;
}

let updating: Promise<boolean> | null = null;
const updateOnce = () => (updating ??= update().finally(() => (updating = null)));
const age = async () => (existsSync(tool) ? Date.now() - (await stat(tool)).mtimeMs : Infinity);

async function haveTool() {
  const old = await age();
  if (old < 14 * 24 * HOUR) return;
  await updateOnce().catch((e) => {
    console.error("yt-dlp could not be downloaded:", e);
    if (old === Infinity) throw new ImportError("yt-tool");
  });
}

const REASONS: [RegExp, string][] = [
  [/not a bot|HTTP Error 429|Too Many Requests/i, "yt-busy"],
  [/Failed to establish|getaddrinfo|Name or service not known|nodename nor servname|resolve host|timed out|Connection (refused|reset)|Network is unreachable|Bad file descriptor/i, "yt-blocked"],
  [/live event will begin|Premieres? in|is offline/i, "yt-live"],
  [/private video|members|confirm your age|age-restricted|video (is )?(unavailable|not available)|not available in your country|been removed|terminated|copyright/i, "yt-closed"],
];
export const whyNot = (stderr: string) => REASONS.find(([sign]) => sign.test(stderr))?.[1] ?? "yt-failed";

async function run(args: string[], minutes = 2): Promise<{ stdout: string; stderr: string }> {
  // The learner's own yt-dlp settings, if any, stay out of it. Node solves YouTube's puzzles, as yt-dlp recommends.
  const common = ["--ignore-config", "--no-progress", "--no-playlist", "--socket-timeout", "15", "--extractor-retries", "1", "--js-runtimes", `node:${process.execPath}`];
  try {
    return await exec(tool, [...common, ...args], { maxBuffer: 100_000_000, timeout: minutes * 60_000 });
  } catch (e: any) {
    const said = String(e?.stderr || e?.message || e).trim();
    console.error("yt-dlp:", said.slice(-600));
    throw new ImportError(whyNot(said));
  }
}

/** The channel behind any link to it: its page, its short name or one of its videos. */
export async function channelOf(link: string): Promise<{ id: string; title: string; image: string | null }> {
  await haveTool();
  const { stdout } = await run(["-J", "--flat-playlist", "--playlist-items", "1", "--ignore-no-formats-error", "--", link]);
  const c = JSON.parse(stdout) as { channel_id?: string; channel?: string; uploader?: string; title?: string; thumbnails?: { id?: string; url?: string; width?: number; height?: number }[] };
  if (!c.channel_id) throw new ImportError("yt-not-channel");
  const face = c.thumbnails?.find((t) => t.id === "avatar_uncropped") ?? c.thumbnails?.find((t) => t.width && t.width === t.height);
  return { id: c.channel_id, title: c.channel ?? c.uploader ?? c.title ?? "YouTube", image: face?.url ?? null };
}

/* ---- The video ---- */

interface Info {
  title?: string; channel?: string; uploader?: string; duration?: number; language?: string | null; live_status?: string;
  subtitles?: Record<string, unknown>; automatic_captions?: Record<string, unknown>; formats?: unknown[];
}

/**
 * Dutch captions written by a person, and the automatic ones of a video spoken in Dutch.
 * YouTube also offers automatic translations into Dutch. Those are not what is said, so they don't count.
 */
export function captionsOf(info: Info) {
  const written = Object.keys(info.subtitles ?? {}).filter((k) => /^nl(-|$)/.test(k)).sort((a, b) => Number(b === "nl-BE") - Number(a === "nl-BE") || a.length - b.length)[0] ?? null;
  const original = Object.keys(info.automatic_captions ?? {}).find((k) => k.endsWith("-orig")) ?? null;
  const automatic = original?.startsWith("nl") ? original : null;
  const spoken = (original ?? info.language ?? "").split("-")[0] || null;
  return { written, automatic, spoken };
}

/** YouTube's own caption format. Sounds such as [Muziek] and speaker marks are left out. */
export function readCaptions(raw: string): Segment[] {
  const out: Segment[] = [];
  for (const e of (JSON.parse(raw) as { events?: { tStartMs?: number; dDurationMs?: number; segs?: { utf8?: string }[] }[] }).events ?? []) {
    const text = (e.segs ?? []).map((s) => s.utf8 ?? "").join("").replace(/\[[^\]]*\]|\([^)]*muziek[^)]*\)|[♪♫]|>>/gi, " ").replace(/\s+/g, " ").replace(/^[-–] ?/, "").trim();
    if (!text) continue;
    const start = (e.tStartMs ?? 0) / 1000;
    // Automatic captions stay on screen while the next line is already spoken.
    const last = out.at(-1);
    if (last && last.end > start) last.end = start;
    out.push({ start, end: start + (e.dDurationMs ?? 0) / 1000, text });
  }
  return out;
}

const wordsIn = (list: Segment[]) => list.reduce((n, s) => n + countWords(s.text), 0);

export interface Seen { info(v: { title?: string; source?: string; duration?: number }): void; progress(share: number): void }

async function read(video: string, seen: Seen): Promise<Segment[]> {
  const work = await mkdtemp(path.join(os.tmpdir(), "vlot-video-"));
  const found = async (start: string) => {
    const name = (await readdir(work)).find((f) => f.startsWith(start) && !f.endsWith(".part"));
    if (!name) throw new ImportError("yt-failed");
    return path.join(work, name);
  };
  try {
    const { stdout: json, stderr } = await run(["-J", "--ignore-no-formats-error", "--", `https://www.youtube.com/watch?v=${video}`]);
    const info = JSON.parse(json) as Info;
    // When YouTube refuses a video, yt-dlp may still answer with its title, and only warn about the rest.
    if (!info.formats?.length && !Object.keys(info.subtitles ?? {}).length && !Object.keys(info.automatic_captions ?? {}).length) {
      console.error("yt-dlp:", stderr.trim().slice(-600));
      throw new ImportError(whyNot(stderr));
    }
    if (info.live_status === "is_live" || info.live_status === "is_upcoming") throw new ImportError("yt-live");
    seen.info({ title: info.title, source: info.channel ?? info.uploader, duration: info.duration });
    const { written, automatic, spoken } = captionsOf(info);
    if (!written && spoken && spoken !== "nl") throw new ImportError("yt-not-dutch");
    const saved = path.join(work, "info.json");
    await writeFile(saved, json);

    const captions = async (code: string) => {
      await run(["--load-info-json", saved, "--skip-download", code.endsWith("-orig") ? "--write-auto-subs" : "--write-subs", "--sub-langs", code, "--sub-format", "json3", "-o", path.join(work, "captions.%(ext)s")]);
      return readCaptions(await readFile(await found("captions."), "utf8"));
    };
    const sound = async () => {
      await run(["--load-info-json", saved, "-f", "ba[ext=m4a]/ba[acodec^=mp4a]/b[ext=mp4]/ba/b", "--max-filesize", String(MAX_MEDIA_BYTES), "-o", path.join(work, "sound.%(ext)s")], 15);
      return transcribeMedia(await decode(await found("sound.")), seen.progress);
    };
    // A person's captions are best. Listening gives full sentences, which YouTube's automatic captions often lack.
    const short = (info.duration ?? 0) <= MAX_MEDIA_SECONDS;
    const ways = [
      written && (() => captions(written)),
      short && localSpeechReady() && sound,
      automatic && (() => captions(automatic)),
      short && !localSpeechReady() && speechReady() && sound,
    ].filter((w) => typeof w === "function");
    let failure: unknown = new ImportError(ways.length ? "no-speech" : "yt-no-words");
    for (const way of ways) {
      try {
        const segments = await way();
        if (wordsIn(segments) >= 20) return segments;
      } catch (e) {
        failure = e;
      }
    }
    throw failure;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export async function readVideo(video: string, seen: Seen): Promise<Segment[]> {
  await haveTool();
  try {
    return await read(video, seen);
  } catch (e) {
    // YouTube may have changed since this version came out, so a newer one gets a second try.
    const code = e instanceof ImportError ? e.message : "";
    if (!["yt-failed", "yt-closed", "yt-busy"].includes(code) || (await age()) < HOUR || !(await updateOnce().catch(() => false))) throw e;
    return read(video, seen);
  }
}
