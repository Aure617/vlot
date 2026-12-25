import { useEffect, useRef, useState } from "react";
import type { Card, Lookup, Mode, TurnStyle } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { explain, t } from "../i18n.ts";
import { TalkClient, type Caption, type Phase } from "../talk.ts";
import { clock, go, Icon, modeName, Problem, useApp } from "../ui.tsx";
import { EngineLine } from "./Lesson.tsx";

let starting = false;
/** Set by the button that opens this screen, so one click is enough. A page reload shows the button again. */
export const autoStart = () => {
  starting = true;
};

export function TalkScreen({ resourceId, mode }: { resourceId: number | null; mode: Mode }) {
  const { status } = useApp();
  const [phase, setPhase] = useState<Phase | "ready">("ready");
  const [error, setError] = useState<unknown>(null);
  const [style, setStyle] = useState<TurnStyle>("tap");
  const [helpers, setHelpers] = useState(true);
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [showPartner, setShowPartner] = useState(status.settings.captions);
  const [words, setWords] = useState<Card[]>([]);
  const [lit, setLit] = useState<number[]>([]);
  const [seconds, setSeconds] = useState(0);
  const [warning, setWarning] = useState("");
  const [muted, setMuted] = useState(false);
  const [asking, setAsking] = useState(false);
  const client = useRef<TalkClient | null>(null);
  const session = useRef(0);
  const failed = useRef(false);

  useEffect(() => {
    if (resourceId) api.resource(resourceId).then((r) => setWords(r.cards), () => {});
    if (starting) {
      starting = false;
      void start();
    }
    return () => client.current?.dispose();
  }, []);

  const live = phase !== "ready" && phase !== "ended" && phase !== "connecting";
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    const leaving = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", leaving);
    // Keeps the phone's screen on while he talks.
    let lock: WakeLockSentinel | undefined;
    navigator.wakeLock?.request("screen").then((l) => (lock = l), () => {});
    return () => {
      clearInterval(timer);
      window.removeEventListener("beforeunload", leaving);
      void lock?.release();
    };
  }, [live]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.repeat || style !== "tap") return;
      if ((e.target as HTMLElement).closest("input, textarea, button, a, select")) return;
      e.preventDefault();
      client.current?.tap();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [style]);

  async function start() {
    setError(null);
    setPhase("connecting");
    failed.current = false;
    try {
      const talk = new TalkClient({
        phase: setPhase,
        ready: (i) => { setStyle(i.turnStyle); setHelpers(i.helpers); },
        caption: (c) => setCaptions((all) => {
          const at = all.findIndex((x) => x.id === c.id);
          return at < 0 ? [...all, c] : all.map((x, i) => (i === at ? c : x));
        }),
        word: (id) => setLit((l) => (l.includes(id) ? l : [...l, id])),
        warning: (code) => setWarning(t(code === "budget" ? "talk.budget" : "talk.lastMinute")),
        error: (code, message) => { failed.current = true; setError({ code, detail: message }); },
        ended: () => { if (!failed.current) go(`/session/${session.current}`); },
      }, status.settings.turnStyle === "auto" || Boolean(status.engines.find((e) => e.id === status.activeEngine)?.duplex));
      client.current = talk;
      session.current = (await api.startSession(resourceId, mode)).id;
      await talk.start(session.current);
    } catch (e) {
      client.current?.dispose();
      failed.current = true;
      setError(e);
      setPhase("ready");
    }
  }

  const leave = () => {
    if (live) client.current?.end();
    else {
      client.current?.dispose();
      go(resourceId ? `/lesson/${resourceId}/talk` : "/");
    }
  };

  const goal = status.settings.minutes * 60;
  const last = [...captions].reverse();
  const partner = last.find((c) => c.who === "partner");
  const mine = last.find((c) => c.who === "you");
  const title = phase === "ready" ? modeName(mode) : phase === "connecting" ? t("talk.connecting") : phase === "partner" ? t("talk.partner") : phase === "thinking" ? t("talk.thinking") : phase === "yours" ? (style === "tap" ? t("talk.yours") : t("talk.auto")) : "";

  return (
    <main className={`talk is-${phase}`} id="main" onClick={(e) => {
      // After a mouse click the button lets go of the keyboard, so the space bar ends the turn again.
      const button = (e.target as HTMLElement).closest("button");
      if (e.detail > 0 && button) button.blur();
    }}>
      <header>
        <button className="btn small" onClick={leave}>{live ? t("talk.end") : t("back")}</button>
        <p aria-label={t("talk.goal", { m: status.settings.minutes })}>{clock(seconds)} <small>/ {status.settings.minutes}:00</small></p>
      </header>
      {live && <progress className="goal" max={goal} value={Math.min(seconds, goal)} aria-hidden="true" />}

      <section className="stage">
        <h1 aria-live="polite">{title}</h1>
        <Voices client={client} active={live} />
        {error ? <Problem error={error} onRetry={phase === "ready" ? start : undefined} /> : null}
        {error && phase === "ended" ? <div className="actions">
          <button className="btn main" onClick={() => { setCaptions([]); setSeconds(0); void start(); }}>{t("retry")}</button>
          {seconds > 20 && <button className="btn" onClick={() => go(`/session/${session.current}`)}>{t("fb.title")}</button>}
        </div> : null}
        {warning && <p className="hint" role="status">{warning}</p>}
        {!warning && live && seconds >= goal && <p className="hint" role="status">{t("talk.goalDone")}</p>}
        {phase === "ready" && !error && <EngineLine />}
      </section>

      {live && (
        <section className="said">
          {partner && showPartner && <p className="line partner" lang="nl"><b className="sr">{t("talk.nathalie")}: </b>{partner.text}</p>}
          {mine && <p className="line you" lang="nl"><b className="sr">{t("talk.you")}: </b>{mine.text}</p>}
        </section>
      )}

      <section className="controls">
        {phase === "ready" && <button className="btn main big" onClick={start}><Icon name="mic" />{t("talk.go")}</button>}
        {live && style === "tap" && (
          <button className="turn" disabled={phase === "thinking"} onClick={() => client.current?.tap()}>
            {phase === "partner" ? t("talk.interrupt") : t("talk.finish")}<small>{t("talk.space")}</small>
          </button>
        )}
        {live && style === "auto" && (
          <button className="btn" aria-pressed={muted} onClick={() => { const on = !muted; setMuted(on); if (client.current) client.current.muted = on; }}>{t(muted ? "talk.unmute" : "talk.mute")}</button>
        )}
        {live && (
          <div className="helpers">
            {helpers && (["unstick", "repeat", "slower"] as const).map((h) => <button key={h} className="btn small" disabled={phase === "thinking"} onClick={() => client.current?.help(h)}>{t(`talk.${h}`)}</button>)}
            <button className="btn small" aria-expanded={asking} onClick={() => setAsking(!asking)}>{t("talk.howto")}</button>
            <button className="btn small" aria-pressed={showPartner} onClick={() => setShowPartner(!showPartner)}>{t("talk.captions")}</button>
          </div>
        )}
        {live && asking && <HowTo onClose={() => setAsking(false)} />}
        {words.length > 0 && phase !== "ended" && (
          <div className="chips" aria-label={t("talk.wordsHint")}>
            <small>{t("talk.wordsHint")}</small>
            <ul>{words.map((w) => <li key={w.id} className={lit.includes(w.id) ? "lit" : ""} title={w.front} lang="nl">{w.back}{lit.includes(w.id) && <Icon name="check" />}</li>)}</ul>
          </div>
        )}
      </section>
    </main>
  );
}

/** Looks up a word without leaving the conversation. */
function HowTo({ onClose }: { onClose(): void }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Lookup | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form className="howto" onKeyDown={(e) => e.key === "Escape" && onClose()} onSubmit={async (e) => {
      e.preventDefault();
      if (!query.trim()) return;
      setBusy(true);
      setProblem("");
      try {
        setFound(await api.lookup(query, "", "to-dutch"));
      } catch (x) {
        setProblem(explain(x));
      }
      setBusy(false);
    }}>
      <input autoFocus value={query} maxLength={200} aria-label={t("talk.howto")} placeholder={t("talk.howtoPlaceholder")} onChange={(e) => setQuery(e.target.value)} />
      <button className="btn small main" disabled={busy}>{busy ? t("look.wait") : "OK"}</button>
      <div aria-live="polite">{found && <><p className="back" lang="nl">{found.term}</p>{found.example && <p className="example"><span lang="nl">{found.example}</span><small>{found.example_translation}</small></p>}</>}{problem && <p className="hint">{problem}</p>}</div>
    </form>
  );
}

/** The last seconds of the conversation: his voice rises above the line, the partner's hangs below it. */
function Voices({ client, active }: { client: React.RefObject<TalkClient | null>; active: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current!;
    const pen = el.getContext("2d")!;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const css = getComputedStyle(el);
    const [you, partner, rest] = ["--you", "--partner", "--line"].map((v) => css.getPropertyValue(v).trim());
    const history: { you: number; partner: number }[] = [];
    let frame = 0;
    let last = 0;
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (now - last < 70) return;
      last = now;
      const scale = devicePixelRatio || 1;
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (el.width !== Math.round(w * scale)) {
        el.width = Math.round(w * scale);
        el.height = Math.round(h * scale);
      }
      const step = 9;
      const slots = Math.ceil(w / step);
      const level = (v: number) => Math.min(1, (v * 2.6) ** 0.65);
      const c = client.current;
      history.push({ you: active && c ? level(c.yourLevel) : 0, partner: active && c ? level(c.partnerLevel) : 0 });
      while (history.length > slots) history.shift();
      pen.setTransform(scale, 0, 0, scale, 0, 0);
      pen.clearRect(0, 0, w, h);
      pen.lineCap = "round";
      pen.lineWidth = 5;
      const mid = h / 2;
      const bar = (x: number, from: number, to: number, color: string) => {
        pen.strokeStyle = color;
        pen.beginPath();
        pen.moveTo(x, from);
        pen.lineTo(x, to);
        pen.stroke();
      };
      const now2 = history.at(-1)!;
      for (let i = 0; i < slots; i++) {
        // With reduced motion the bars stay in place and only change height.
        const p = calm ? now2 : history[history.length - slots + i];
        const x = w - (slots - i) * step + step / 2;
        const shape = calm ? 0.4 + 0.6 * Math.abs(Math.sin(i * 1.7)) : 1;
        const a = (p?.you ?? 0) * shape * (mid - 12);
        const b = (p?.partner ?? 0) * shape * (mid - 12);
        bar(x, mid - 6, mid - 6 - a, a > 1.5 ? you! : rest!);
        bar(x, mid + 6, mid + 6 + b, b > 1.5 ? partner! : rest!);
      }
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [active]);
  return <canvas ref={canvas} className="voices" aria-hidden="true" />;
}
