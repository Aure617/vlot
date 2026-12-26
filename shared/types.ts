export type UiLang = "fr" | "en" | "nl";
export type NativeLang = "fr" | "en";
export type Level = "A2" | "B1" | "B2" | "C1";
export type Mode = "retell" | "discuss" | "debate" | "chat";
export type EngineId = "gemini-live" | "gemini-duplex" | "gpt-live" | "local";
export type TurnStyle = "tap" | "auto";

export interface Settings {
  onboarded: boolean;
  name: string;
  ui: UiLang;
  native: NativeLang;
  level: Level;
  /** "auto" picks the best engine that is ready. */
  engine: EngineId | "auto";
  turnStyle: TurnStyle;
  /** Seconds of silence tolerated before the partner answers, in hands-free mode. */
  patience: number;
  slowSpeech: boolean;
  /** Show the partner's words on screen while talking. */
  captions: boolean;
  minutes: number;
  geminiVoice: string;
  openaiVoice: string;
  textProvider: TextProviderId | "auto";
  textModel: string;
  sources: Source[];
}

export type TextProviderId = "anthropic" | "openrouter" | "gemini" | "openai" | "ollama";

export type ResourceKind = "article" | "text" | "audio" | "youtube";

/** A news site, podcast or YouTube channel the learner follows. */
export type SourceKind = "news" | "podcast" | "youtube";
export interface Source { kind: SourceKind; title: string; /** Where its news comes from. */ feed: string; image: string | null }

export interface Show { title: string; author: string; feed: string; image: string | null }
export type PodcastFound =
  | { kind: "shows"; shows: Show[] }
  | { kind: "show"; title: string; feed: string; image: string | null; episodes: Episode[] }
  | { kind: "episode"; show: string; episode: Episode };
export type ResourceStatus = "importing" | "preparing" | "ready" | "error";

export interface Segment {
  start: number;
  end: number;
  text: string;
  /** When each breath inside this paragraph starts and ends, and how many words it holds. */
  cues?: { start: number; end: number; words: number }[];
}

export interface Prepared {
  summary: string;
  level: string;
  keyPoints: string[];
  questions: string[];
  debate: { statement: string; for: string[]; against: string[] };
}

export interface ResourceSummary {
  id: number;
  kind: ResourceKind;
  title: string;
  source: string;
  url: string | null;
  status: ResourceStatus;
  error: string | null;
  progress: number;
  words: number;
  duration: number | null;
  createdAt: string;
  sessions: number;
  /** Words and sentences the learner saved from it. */
  saves: number;
}

export interface Resource extends ResourceSummary {
  text: string;
  segments: Segment[] | null;
  youtubeId: string | null;
  hasMedia: boolean;
  prepared: Prepared | null;
  cards: Card[];
}

export type CardKind = "word" | "mistake";
export type WordKind = "noun" | "verb" | "adjective" | "adverb" | "expression" | "sentence" | "other" | "";

export interface Grammar {
  article: "de" | "het" | null;
  /** The forms are empty for regular verbs. */
  verb: { regular: boolean; past: string; participle: string } | null;
}

/** Where a word comes from. */
export interface CardSource {
  id: number;
  title: string;
  source: string;
  kind: ResourceKind;
  /** The words as they stand in that text. */
  quote: string;
  sentence: string;
  /** False when the lesson suggested the word and the learner did not save it. */
  saved: boolean;
}

export interface Card {
  id: number;
  kind: CardKind;
  /** What the learner sees: the translation, or what they said. */
  front: string;
  /** What the learner has to say aloud. */
  back: string;
  example: string;
  exampleTranslation: string;
  note: string;
  wordKind: WordKind;
  grammar: Grammar;
  /** Saved by the learner, not only suggested by a lesson. */
  saved: boolean;
  /** The translation is still on its way. */
  pending: boolean;
  sources: CardSource[];
  createdAt: string;
  resourceId: number | null;
  due: string | null;
  interval: number;
  reps: number;
  lapses: number;
  used: number;
}

export type Grade = "again" | "hard" | "good" | "easy";

export interface Turn {
  id: string;
  who: "you" | "partner";
  text: string;
  /** Position in the session recording, in seconds. Only for the learner's own turns. */
  from?: number;
  to?: number;
}

export interface Mistake {
  said: string;
  better: string;
  why: string;
  kind: string;
  turnId?: string;
  cardId?: number;
}

export interface Feedback {
  praise: string;
  focus: string;
  mistakes: Mistake[];
  upgrades: { said: string; better: string; why: string }[];
  covered: string[];
  missed: string[];
  wordsUsed: string[];
  wordsMissed: string[];
}

export interface SessionSummary {
  id: number;
  resourceId: number | null;
  resourceTitle: string;
  mode: Mode;
  engine: EngineId;
  startedAt: string;
  status: "talking" | "analysing" | "done" | "error" | "empty";
  yourSeconds: number;
  partnerSeconds: number;
  yourWords: number;
  cost: number;
}

export interface Session extends SessionSummary {
  turns: Turn[];
  feedback: Feedback | null;
  error: string | null;
  hasRecording: boolean;
}

export interface EngineStatus {
  id: EngineId;
  ready: boolean;
  /** Why it is not ready: a short code the interface translates. */
  missing: "gemini-key" | "openai-key" | "speech-models" | "text-model" | null;
  free: boolean;
  duplex: boolean;
  tapToTalk: boolean;
  pricePerMinute: number;
}

/** A running or finished installation of the free version. */
export interface Setup { what: "speech" | "model"; percent: number; error: string | null }

export interface Status {
  needsLogin: boolean;
  settings: Settings;
  engines: EngineStatus[];
  activeEngine: EngineId | null;
  text: { provider: TextProviderId; model: string; label: string } | null;
  keys: Record<"gemini" | "openai" | "anthropic" | "openrouter", boolean>;
  localSpeech: boolean;
  ollamaRunning: boolean;
  /** The language model that suits this computer best. */
  localModel: { name: string; size: string; installed: boolean };
  setup: Setup | null;
  dueCards: number;
  paidMinutesLeft: number | null;
}

export interface Suggestion {
  title: string;
  url: string;
  /** The sound file of a podcast episode. */
  audio: string | null;
  duration: string;
  summary: string;
  date: string | null;
  image: string | null;
}
export interface SourceNews { source: Source; items: Suggestion[]; error: string | null }
export interface Episode { title: string; url: string; date: string | null; duration: string; summary: string }

export interface Progress {
  days: { date: string; yourSeconds: number; sessions: number; reviews: number }[];
  totals: { sessions: number; yourMinutes: number; wordsKnown: number; wordsLearning: number; mistakesFixed: number; mistakesOpen: number; cost: number };
  streak: number;
  pace: { date: string; wordsPerMinute: number; share: number }[];
  topMistakes: { kind: string; count: number }[];
}

/* ---- Conversation socket ---------------------------------------------------------------- */

/** Browser to server. Microphone audio travels as binary frames: 16 kHz, mono, 16-bit. */
export type ClientMessage =
  | { type: "turn_start" }
  | { type: "turn_end" }
  | { type: "mute"; on: boolean }
  | { type: "say"; what: "repeat" | "slower" | "unstick" }
  | { type: "playing"; on: boolean }
  /** Duplex engines connect the browser straight to the provider, so it reports back. */
  | { type: "offer"; sdp: string }
  | { type: "provider_ready" }
  | { type: "heard"; id: string; who: "you" | "partner"; text: string; final: boolean }
  | { type: "usage"; seconds: number }
  | { type: "end" };

/** Server to browser. Partner audio travels as binary frames: 24 kHz, mono, 16-bit. */
export type ServerMessage =
  | { type: "ready"; engine: EngineId; transport: "socket" | "webrtc"; turnStyle: TurnStyle; helpers: boolean; maxSeconds: number }
  | { type: "answer"; sdp: string }
  | { type: "state"; state: "listening" | "thinking" | "speaking" }
  | { type: "caption"; id: string; who: "you" | "partner"; text: string; final: boolean }
  | { type: "interrupted" }
  | { type: "word"; cardId: number }
  | { type: "warning"; code: "time" | "budget" }
  | { type: "error"; code: string; message: string }
  | { type: "ended"; reason: "you" | "time" | "budget" | "error" };

/** What the reader gets back when he taps a word or highlights a passage. */
export interface Lookup { kind: WordKind; grammar: Grammar; term: string; translation: string; example: string; example_translation: string; note: string }
export interface Pair { dutch: string; translation: string }
export interface Examples { examples: Pair[]; combinations: Pair[] }
export interface Translation { translation: string; expressions: Pair[] }
/** Longest passage he can have translated at once, in characters. */
export const MAX_PASSAGE = 700;
/** Longest passage he can save, and the most words that still make a fair spoken exercise. */
export const MAX_SAVED = 500;
export const MAX_SPOKEN_WORDS = 15;
