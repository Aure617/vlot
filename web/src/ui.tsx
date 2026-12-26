import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Mode, SessionSummary, Status } from "../../shared/types.ts";
import { say } from "./api.ts";
import { explain, lang, t, type Key } from "./i18n.ts";

export interface App { status: Status; setStatus(s: Status): void; refresh(): Promise<void>; notify(text: string): void }
export const AppContext = createContext<App | null>(null);
export const useApp = () => useContext(AppContext)!;

export const go = (path: string) => {
  location.hash = path;
};

const PATHS = {
  plus: "M12 5v14M5 12h14", search: "M11 5a6 6 0 1 0 0 12a6 6 0 0 0 0-12zM15.5 15.5L20 20", keep: "M7 4h10v16l-5-4-5 4z",
  article: "M6 4h12v16H6zM9 8.5h6M9 12h6M9 15.5h4", podcast: "M12 10.5a1.8 1.8 0 1 0 0 3.6a1.8 1.8 0 0 0 0-3.6zM12 14.5V20M8 16a5.5 5.5 0 1 1 8 0M5.5 18.5a9 9 0 1 1 13 0", video: "M4 6h16v12H4zM10.5 9.5v5l4-2.5z",
  library: "M5 4v16M9 4v16M13 4.5l5.5 15M5 4h4M5 20h4", thesaurus: "M5 5.5A1.5 1.5 0 0 1 6.5 4H19v13H6.5A1.5 1.5 0 0 0 5 18.5zM5 18.5A1.5 1.5 0 0 0 6.5 20H19v-3M9 8h6",
  back: "M15 5l-7 7 7 7", close: "M6 6l12 12M18 6L6 18", play: "M8 5.5v13l10.5-6.5z", mic: "M12 4a3 3 0 0 0-3 3v4a3 3 0 0 0 6 0V7a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v3",
  check: "M5 12.5l4.5 4.5L19 7.5", today: "M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z", review: "M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5",
  progress: "M5 20v-6M12 20V5M19 20v-9", settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4", trash: "M5 7h14M10 4h4M7 7l1 13h8l1-13", file: "M12 16V5M7.5 9.5L12 5l4.5 4.5M5 19h14", stop: "M7 7h10v10H7z", more: "M9 5l7 7-7 7",
};
export function Icon({ name }: { name: keyof typeof PATHS }) {
  const solid = name === "play" || name === "stop";
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" fill={solid ? "currentColor" : "none"} stroke={solid ? "none" : "currentColor"} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[name]} />
    </svg>
  );
}

/** Loads data and exposes the error instead of throwing it away. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]): { data: T | null; error: unknown; reload(): Promise<void>; set(v: T): void } {
  const [data, set] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const turn = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const v = await load();
      if (mine === turn.current) {
        set(v);
        setError(null);
      }
    } catch (e) {
      if (mine === turn.current) setError(e);
    }
  }, deps);
  useEffect(() => {
    void reload();
    return () => void turn.current++;
  }, [reload]);
  return { data, error, reload, set };
}

export const Problem = ({ error, onRetry }: { error: unknown; onRetry?: () => void }) => (
  <div className="problem" role="alert">
    <p>{explain(error)}</p>
    {onRetry && <button className="btn small" onClick={onRetry}>{t("retry")}</button>}
  </div>
);
export const Loading = ({ text = t("loading") }: { text?: string }) => <p className="loading" role="status"><span className="pulse" aria-hidden="true" />{text}</p>;

export function SayButton({ text, label = t("listen"), quiet = false }: { text: string; label?: string; quiet?: boolean }) {
  const { notify } = useApp();
  const [busy, setBusy] = useState(false);
  return (
    <button
      className={quiet ? "round" : "btn small"} aria-label={quiet ? `${label}: ${text}` : undefined} title={quiet ? label : undefined} disabled={busy}
      onClick={async () => {
        setBusy(true);
        await say(text).catch((e) => notify(explain(e)));
        setBusy(false);
      }}
    >
      <Icon name="play" />{!quiet && label}
    </button>
  );
}

/** The two voices of the app: the learner above the line, the partner below it. */
export const VoiceBar = ({ yours, partner }: { yours: number; partner: number }) => {
  const share = yours + partner > 0 ? yours / (yours + partner) : 0;
  const pct = Math.round(share * 100);
  return (
    <div className="voicebar" role="img" aria-label={`${t("talk.you")} ${pct}%, ${t("talk.nathalie")} ${100 - pct}%`}>
      <span className="you" style={{ flexGrow: Math.max(share, 0.02) }} />
      <span className="partner" style={{ flexGrow: Math.max(1 - share, 0.02) }} />
    </div>
  );
};

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
export const money = (usd: number) => (usd > 0 && usd < 0.01 ? "< 0.01" : usd.toFixed(2));
export const modeName = (m: Mode) => t(`mode.${m}` as Key);
export const mistakeKind = (k: string) => t((k === "article" ? "kind.articleWord" : `kind.${["word-order", "verb", "preposition", "vocabulary", "pronoun"].includes(k) ? k : "other"}`) as Key);
const locale = () => ({ fr: "fr-BE", en: "en-GB", nl: "nl-BE" })[lang()];
export const shortDate = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString(locale(), { day: "numeric", month: "short" });
export const longDay = (iso: string) => new Date(iso).toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric" });
export const longDate = (d = new Date()) => d.toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long" });

export const SessionRow = ({ s }: { s: SessionSummary }) => (
  <li>
    <a className="row" href={`#/session/${s.id}`}>
      <span className="row-main"><strong>{s.resourceTitle || modeName("chat")}</strong><small>{shortDate(s.startedAt)}{s.resourceTitle ? ` · ${modeName(s.mode)}` : ""}</small></span>
      <span className="row-side">{clock(s.yourSeconds)}</span>
      <Icon name="more" />
    </a>
  </li>
);

export function Page({ title, back, children, actions, size = "" }: { title?: ReactNode; back?: string; size?: "" | "broad" | "wide"; children: ReactNode; actions?: ReactNode }) {
  return (
    <main className={`page ${size}`} id="main" tabIndex={-1}>
      {(title || back) && (
        <header className="page-head">
          {back && <a className="round" href={back} aria-label={t("back")}><Icon name="back" /></a>}
          {title && <h1>{title}</h1>}
          {actions}
        </header>
      )}
      {children}
    </main>
  );
}
