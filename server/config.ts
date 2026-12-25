import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const envFile = path.join(root, ".env");
if (existsSync(envFile) && process.env.VLOT_IGNORE_ENV_FILE !== "1") process.loadEnvFile(envFile);

const env = (name: string, fallback = "") => (process.env[name] ?? "").trim() || fallback;
const num = (name: string, fallback: number) => {
  const n = Number(env(name));
  return Number.isFinite(n) && env(name) !== "" ? n : fallback;
};

export const config = {
  port: num("PORT", 4400),
  host: env("HOST", "127.0.0.1"),
  dataDir: path.resolve(root, env("DATA_DIR", "data")),
  modelsDir: path.resolve(root, env("MODELS_DIR", "models")),
  /** Needed as soon as the app is reachable by anyone other than this computer. */
  password: env("APP_PASSWORD"),
  /** Hard stop for one conversation, so a forgotten tab cannot run up a bill. */
  maxSessionMinutes: num("MAX_SESSION_MINUTES", 30),
  /** Paid conversation minutes allowed per day. 0 means no limit. */
  dailyPaidMinutes: num("DAILY_PAID_MINUTES", 60),
  keepRecordingsDays: num("KEEP_RECORDINGS_DAYS", 14),
  ollamaUrl: env("OLLAMA_URL", "http://127.0.0.1:11434"),
  localModel: env("LOCAL_MODEL"),
  /** Overridable so the tests can stand in for the real services. */
  geminiUrl: env("GEMINI_BASE_URL", "https://generativelanguage.googleapis.com"),
  openaiUrl: env("OPENAI_BASE_URL", "https://api.openai.com"),
  openrouterUrl: env("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1"),
  anthropicUrl: env("ANTHROPIC_BASE_URL"),
  appleUrl: env("APPLE_PODCASTS_URL", "https://itunes.apple.com"),
  spotifyUrl: env("SPOTIFY_URL", "https://open.spotify.com"),
  youtubeUrl: env("YOUTUBE_URL", "https://www.youtube.com"),
  ytDlpUrl: env("YTDLP_URL", "https://github.com/yt-dlp/yt-dlp/releases/latest/download"),
};

mkdirSync(config.dataDir, { recursive: true });

export const KEY_NAMES = ["gemini", "openai", "anthropic", "openrouter"] as const;
export type KeyName = (typeof KEY_NAMES)[number];

const ENV_KEYS: Record<KeyName, string> = {
  gemini: "GEMINI_API_KEY",
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
};
const keyFile = path.join(config.dataDir, "keys.json");

function readKeys(): Partial<Record<KeyName, string>> {
  try {
    return JSON.parse(readFileSync(keyFile, "utf8"));
  } catch {
    return {};
  }
}

/** A key typed in Settings wins over one from the .env file. Keys never leave the server. */
export function apiKey(name: KeyName): string {
  return readKeys()[name] || env(ENV_KEYS[name]);
}

export function setApiKey(name: KeyName, value: string) {
  const keys = readKeys();
  if (value.trim()) keys[name] = value.trim();
  else delete keys[name];
  writeFileSync(keyFile, JSON.stringify(keys, null, 2), { mode: 0o600 });
  chmodSync(keyFile, 0o600);
}
