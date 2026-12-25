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
  feeds: string[];
}

export type TextProviderId = "anthropic" | "openrouter" | "gemini" | "openai" | "ollama";

export type ResourceKind = "article" | "text" | "audio" | "youtube";
export interface Show { title: string; author: string; feed: string }
export type PodcastFound =
  | { kind: "shows"; shows: Show[] }
  | { kind: "show"; title: string; episodes: Episode[] }
  | { kind: "episode"; show: string; episode: Episode };
export type ResourceStatus = "importing" | "preparing" | "ready" | "error";

export interface Segment { start: number; end: number; text: string }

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

export interface Suggestion { title: string; url: string; source: string; summary: string; date: string | null; image: string | null }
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
export interface Lookup { term: string; translation: string; example: string; example_translation: string; note: string }
export interface Pair { dutch: string; translation: string }
export interface Examples { examples: Pair[]; combinations: Pair[] }
export interface Translation { translation: string; expressions: Pair[] }
/** Longest passage he can have translated at once, in characters. */
export const MAX_PASSAGE = 700;
