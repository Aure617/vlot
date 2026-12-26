/** Runs an import in the background and records how far it got, so the screen can show it. */
import path from "node:path";
import { config } from "../config.ts";
import { addResource, countWords, findByUrl, updateResource } from "../db.ts";
import { prepare } from "../lesson/prepare.ts";
import { transcribeMedia } from "../speech/index.ts";
import { cleanTranscript, importArticle, isYoutube, timedLines, youtubeId } from "./article.ts";
import { decode, download, mediaType } from "./media.ts";
import { get, ImportError } from "./net.ts";
import { readVideo } from "./youtube.ts";
import type { Segment } from "../../shared/types.ts";

const code = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The title and source are known already when it comes from a source he follows. */
export async function fromLink(link: string, title = "", source = ""): Promise<number> {
  const video = youtubeId(link);
  if (video) {
    // One address per video, whatever the link carries along (a start time, a playlist).
    const url = `https://www.youtube.com/watch?v=${video}`;
    const known = findByUrl(url);
    if (known) return known;
    const id = addResource({ kind: "youtube", title: title || "YouTube", source: source || "YouTube", url, youtubeId: video, status: "importing" });
    void watch(id, video);
    return id;
  }
  if (isYoutube(link)) throw new ImportError("yt-not-video");
  const url = URL.canParse(link) ? new URL(link) : null;
  if (!url || !/^https?:$/.test(url.protocol)) throw new ImportError("bad-link");
  if (mediaType(url.pathname)) return fromAudioLink(link, decodeURIComponent(path.basename(url.pathname)), url.hostname);
  const id = addResource({ kind: "article", title: title || url.hostname.replace(/^www\./, ""), source: source || url.hostname, url: link, status: "importing" });
  void (async () => {
    try {
      const a = await importArticle(link);
      updateResource(id, { title: a.title, source: source || a.source, text: a.text });
      await prepare(id);
    } catch (e) {
      updateResource(id, { status: "error", error: code(e) });
    }
  })();
  return id;
}

/** Gets the words of a video, then prepares the lesson. When that fails, the learner can still paste the transcript. */
export async function watch(id: number, video: string) {
  // The title comes quickly this way, and also when the rest fails.
  void get(`${config.youtubeUrl}/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${video}`)}`, "application/json", 8000)
    .then(async ({ res }) => {
      const { title } = (await res.json()) as { title?: string };
      if (title) updateResource(id, { title });
    })
    .catch(() => {});
  try {
    updateResource(id, { status: "importing", error: null, progress: 0 });
    let shown = 0;
    const segments = paragraphs(await readVideo(video, {
      info: ({ title, source, duration }) => updateResource(id, { ...(title ? { title } : {}), ...(source ? { source: `YouTube, ${source}` } : {}), ...(duration ? { duration } : {}) }),
      progress: (share) => {
        if (share - shown < 0.02) return;
        shown = share;
        updateResource(id, { progress: share });
      },
    }));
    updateResource(id, { segments, text: segments.map((s) => s.text).join(" "), progress: 1 });
    await prepare(id);
  } catch (e) {
    updateResource(id, { status: "error", error: code(e) });
  }
}

export function fromText(title: string, text: string): number {
  const clean = cleanTranscript(text);
  if (countWords(clean) < 30) throw new ImportError("too-short");
  const id = addResource({ kind: "text", title: title.trim(), text: clean, status: "preparing" });
  void prepare(id);
  return id;
}

export function addTranscript(id: number, text: string) {
  const clean = cleanTranscript(text);
  if (countWords(clean) < 30) throw new ImportError("too-short");
  const segments = paragraphs(timedLines(text));
  updateResource(id, { text: segments.length ? segments.map((s) => s.text).join("\n") : clean, ...(segments.length ? { segments } : {}), status: "preparing", error: null });
  void prepare(id);
}

export function fromAudioLink(link: string, title: string, source: string): number {
  const id = addResource({ kind: "audio", title, source, url: link, status: "importing" });
  void (async () => {
    try {
      const { file, type } = await download(link, id);
      await listen(id, file, type);
    } catch (e) {
      updateResource(id, { status: "error", error: code(e) });
    }
  })();
  return id;
}

/** Speech is cut at every breath. For reading, those pieces are joined into short paragraphs that end with a sentence. */
export function paragraphs(list: Segment[]): Segment[] {
  const out: Segment[] = [];
  for (const s of list) {
    const last = out.at(-1);
    const full = last && last.end - last.start >= 12 && /[.!?…]["”']?$/.test(last.text);
    const cue = { start: s.start, end: s.end, words: s.text.split(/\s+/).filter(Boolean).length };
    if (!last || full || last.end - last.start >= 30 || s.start - last.end > 4) out.push({ ...s, cues: [cue] });
    else {
      last.cues!.push(cue);
      last.text += ` ${s.text}`;
      last.end = s.end;
    }
  }
  return out;
}

/** Transcribes a stored file, then prepares the lesson. */
export async function listen(id: number, file: string, type: string) {
  try {
    updateResource(id, { media: file, mediaType: type, status: "importing", progress: 0.02 });
    const pcm = await decode(file);
    updateResource(id, { duration: pcm.length / 16000 });
    let shown = 0;
    const segments = paragraphs(await transcribeMedia(pcm, (share) => {
      if (share - shown < 0.02) return;
      shown = share;
      updateResource(id, { progress: share });
    }));
    const text = segments.map((s) => s.text).join(" ");
    if (countWords(text) < 20) throw new ImportError("no-speech");
    updateResource(id, { segments, text, progress: 1 });
    await prepare(id);
  } catch (e) {
    updateResource(id, { status: "error", error: code(e) });
  }
}
