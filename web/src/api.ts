import type { Card, Examples, Grade, Lookup, Mode, PodcastFound, Progress, Resource, ResourceSummary, Session, SessionSummary, Settings, Show, SourceNews, Status, Translation, WordKind } from "../../shared/types.ts";

export class ApiError extends Error {
  code: string;
  detail: string;
  constructor(code: string, detail = "") {
    super(code);
    this.code = code;
    this.detail = detail;
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...init, headers: { "x-vlot": "1", ...init.headers } });
  } catch {
    throw new ApiError("offline");
  }
  if (res.ok) return (await res.json()) as T;
  const body = (await res.json().catch(() => ({}))) as { error?: string; detail?: string };
  if (res.status === 401 && body.error === "login") window.dispatchEvent(new Event("vlot-login"));
  throw new ApiError(body.error ?? "server", body.detail);
}
const send = <T>(method: string, path: string, body?: unknown) =>
  call<T>(path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

export interface Heard { text: string; score: number; ok: boolean; words: { word: string; ok: boolean }[] }
export interface GoogleVoice { id: string; name: string; gender: string; language: string }

export const api = {
  login: (password: string) => send("POST", "/login", { password }),
  status: () => call<Status>("/status"),
  saveSettings: (s: Partial<Settings>) => send<Status>("PUT", "/settings", s),
  saveKeys: (k: Record<string, string>) => send<Status>("PUT", "/keys", k),
  setup: (what: "speech" | "model") => send<Status>("POST", "/setup", { what }),
  voices: () => call<GoogleVoice[]>("/voices"),
  news: (feed: string) => call<SourceNews>(`/news?feed=${encodeURIComponent(feed)}`),
  /** Several podcasts can have the name he typed. Then they come back to choose from. */
  follow: (query: string) => send<{ shows: Show[] | null; status: Status }>("POST", "/sources", { query }),
  unfollow: (feed: string) => send<Status>("DELETE", "/sources", { feed }),
  resources: () => call<ResourceSummary[]>("/resources"),
  resource: (id: number) => call<Resource>(`/resources/${id}`),
  add: (b: { url: string; title?: string; source?: string } | { text: string; title: string } | { audio: string; title: string; source: string }) => send<{ id: number }>("POST", "/resources", b),
  upload: (f: File) => call<{ id: number }>(`/resources/upload?name=${encodeURIComponent(f.name)}`, { method: "POST", body: f }),
  /** Takes a link from Apple Podcasts or Spotify, an RSS feed, or a name. */
  podcast: (q: string) => call<PodcastFound>(`/podcast?q=${encodeURIComponent(q)}`),
  transcript: (id: number, text: string) => send("POST", `/resources/${id}/transcript`, { text }),
  retry: (id: number) => send("POST", `/resources/${id}/retry`),
  remove: (id: number) => send("DELETE", `/resources/${id}`),
  lookup: (query: string, sentence: string, direction: "from-dutch" | "to-dutch") => send<Lookup>("POST", "/lookup", { query, sentence, direction }),
  examples: (term: string, translation: string) => send<Examples>("POST", "/examples", { term, translation }),
  translate: (text: string, context: string) => send<Translation>("POST", "/translate", { text, context }),
  due: () => call<Card[]>("/cards?due=1"),
  cards: () => call<Card[]>("/cards"),
  addCard: (c: { kind: "word" | "mistake"; front: string; back: string; example?: string; exampleTranslation?: string; note?: string; resourceId?: number | null; wordKind?: WordKind; article?: string; quote?: string; sentence?: string }) => send<Card>("POST", "/cards", c),
  saveCard: (id: number, resourceId: number) => send("POST", `/cards/${id}/save`, { resourceId }),
  translateCard: (id: number) => send("POST", `/cards/${id}/translate`),
  /** Keeps a sentence that was just heard. Its translation follows. */
  clip: (resourceId: number, text: string) => send<Card>("POST", `/resources/${resourceId}/clip`, { text }),
  review: (id: number, grade: Grade) => send<{ due: string; interval: number }>("POST", `/cards/${id}/review`, { grade }),
  /** With a lesson, only that lesson lets go of the word. */
  forget: (id: number, resourceId?: number) => send("DELETE", `/cards/${id}${resourceId ? `?from=${resourceId}` : ""}`),
  listen: (pcm: Int16Array, expected: string, mistake: string) => call<Heard>(`/listen?expected=${encodeURIComponent(expected)}&mistake=${encodeURIComponent(mistake)}`, { method: "POST", body: pcm.buffer as ArrayBuffer }),
  startSession: (resourceId: number | null, mode: Mode) => send<{ id: number }>("POST", "/sessions", { resourceId, mode }),
  sessions: () => call<SessionSummary[]>("/sessions"),
  session: (id: number) => call<Session>(`/sessions/${id}`),
  retrySession: (id: number) => send("POST", `/sessions/${id}/retry`),
  progress: () => call<Progress>("/progress"),
};

let playing: HTMLAudioElement | null = null;
/** Plays one clip at a time. */
export function play(url: string): Promise<void> {
  playing?.pause();
  const audio = new Audio(url);
  playing = audio;
  return new Promise((resolve, reject) => {
    audio.onended = () => resolve();
    audio.onpause = () => resolve();
    audio.onerror = () => reject(new ApiError("no-speech-service"));
    audio.play().catch(reject);
  });
}
export const stopPlaying = () => playing?.pause();
export const say = (text: string, slow = false) => play(`/api/speak?text=${encodeURIComponent(text.slice(0, 600))}${slow ? "&slow=1" : ""}`);
export const replay = (session: number, from: number, to: number) => play(`/api/sessions/${session}/audio?from=${Math.max(0, from - 0.2)}&to=${to + 0.2}`);
