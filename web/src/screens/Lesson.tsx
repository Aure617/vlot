import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type RefObject } from "react";
import { MAX_PASSAGE, MAX_SAVED, MAX_SPOKEN_WORDS, type Card, type Mode, type Resource } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { explain, t } from "../i18n.ts";
import { bare, findMarks, lastWords, split, timesOf } from "../marks.ts";
import { Paragraph } from "../Paragraph.tsx";
import { clock, go, Icon, Loading, money, Page, Problem, useApp, useLoad } from "../ui.tsx";
import { Meaning, type Asked } from "../Meaning.tsx";
import { WordList } from "../Words.tsx";
import { Drill } from "./Drill.tsx";
import { autoStart } from "./Talk.tsx";

type Tab = "read" | "words" | "talk";

export function Lesson({ id, tab: wanted }: { id: number; tab?: string }) {
  const { data: r, error, reload } = useLoad(() => api.resource(id), [id]);
  const busy = r?.status === "importing" || r?.status === "preparing";
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => void reload(), 1500);
    return () => clearInterval(timer);
  }, [busy, reload]);
  const translating = r?.cards.some((c) => c.pending);
  useEffect(() => {
    if (!translating) return;
    const timer = setInterval(() => void reload(), 1500);
    return () => clearInterval(timer);
  }, [translating, reload]);
  if (error) return <Page back="#/"><Problem error={error} onRetry={reload} /></Page>;
  if (!r) return <Page back="#/"><Loading /></Page>;

  const media = r.kind === "audio" || r.kind === "youtube";
  const tab: Tab = wanted === "words" || wanted === "talk" ? wanted : "read";
  const state = r.status === "importing" ? (r.progress > 0.02 ? t("st.transcribing", { n: Math.round(r.progress * 100) }) : t("st.importing")) : r.status === "preparing" ? t("st.preparing") : "";
  return (
    <Page size={tab === "read" ? "wide" : ""} back="#/" title={<span lang="nl">{r.title}</span>}>
      <p className="meta">
        {[r.source, r.words ? t("words", { n: r.words }) : "", r.prepared?.level].filter(Boolean).join(" · ")}
        {r.url && <> · <a href={r.url} target="_blank" rel="noreferrer">{t("read.source")}</a></>}
      </p>
      <nav className="steps" aria-label={r.title}>
        {([["read", media ? "tab.listen" : "tab.read"], ["words", "tab.words"], ["talk", "tab.talk"]] as const).map(([to, label]) => (
          <a key={to} href={`#/lesson/${id}/${to}`} aria-current={tab === to ? "step" : undefined}>{t(label)}</a>
        ))}
      </nav>
      {state && <Loading text={state} />}
      {r.status === "error" && <Problem error={r.error ?? "server"} onRetry={async () => { await api.retry(id).catch(() => {}); await reload(); }} />}
      {r.status === "error" && r.youtubeId && !r.text ? <Transcript r={r} onDone={reload} />
        : tab === "read" ? <Read r={r} media={media} reload={reload} />
        : tab === "words" ? <Words r={r} reload={reload} />
        : <TalkChoice r={r} />}
    </Page>
  );
}

const TUBE = "https://www.youtube-nocookie.com";

const Video = ({ id, from, frame, onLoad }: { id: string; from?: { at: number } | null; frame?: RefObject<HTMLIFrameElement | null>; onLoad?(): void }) => (
  <iframe ref={frame} onLoad={onLoad} className="video" src={`${TUBE}/embed/${id}?rel=0&playsinline=1&enablejsapi=1&origin=${encodeURIComponent(location.origin)}${from ? `&start=${Math.floor(from.at)}&autoplay=1` : ""}`}
    title="YouTube" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" referrerPolicy="strict-origin-when-cross-origin" />
);

/** Follows and steers YouTube's player with plain messages, so no YouTube script has to run inside the app. */
function useTube() {
  const frame = useRef<HTMLIFrameElement>(null);
  const [time, setTime] = useState(0);
  const [from, setFrom] = useState<{ at: number; n: number } | null>(null);
  const answers = useRef(false);
  const timer = useRef(0);
  const tell = (m: object) => frame.current?.contentWindow?.postMessage(JSON.stringify(m), TUBE);
  useEffect(() => {
    const hear = (e: MessageEvent) => {
      if (e.origin !== TUBE || e.source !== frame.current?.contentWindow || typeof e.data !== "string") return;
      try {
        const now = (JSON.parse(e.data) as { info?: { currentTime?: number } }).info?.currentTime;
        answers.current = true;
        if (typeof now === "number") setTime(now);
      } catch { /* not for us */ }
    };
    window.addEventListener("message", hear);
    return () => {
      window.removeEventListener("message", hear);
      clearInterval(timer.current);
    };
  }, []);
  /** The player only starts to talk once it has been spoken to, and it may not be ready the first time. */
  const onLoad = () => {
    answers.current = false;
    let tries = 0;
    clearInterval(timer.current);
    timer.current = window.setInterval(() => {
      if (answers.current || ++tries > 40) clearInterval(timer.current);
      else tell({ event: "listening", id: 1, channel: "widget" });
    }, 250);
  };
  const seek = (at: number) => {
    // A player that does not answer is loaded again at the right moment instead.
    if (!answers.current) return setFrom((f) => ({ at, n: (f?.n ?? 0) + 1 }));
    tell({ event: "command", func: "seekTo", args: [at, true] });
    tell({ event: "command", func: "playVideo", args: [] });
  };
  return { frame, time, from, onLoad, seek };
}

function Transcript({ r, onDone }: { r: Resource; onDone(): void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<unknown>(null);
  return (
    <form className="stack" onSubmit={async (e) => {
      e.preventDefault();
      try {
        await api.transcript(r.id, text);
        onDone();
      } catch (x) {
        setError(x);
      }
    }}>
      {r.youtubeId && <Video id={r.youtubeId} />}
      <label className="field"><span>{t("yt.need")}</span><textarea rows={8} value={text} placeholder={t("yt.paste")} onChange={(e) => setText(e.target.value)} /></label>
      {error ? <Problem error={error} /> : null}
      <button className="btn main" disabled={!text.trim()}>{t("yt.go")}</button>
    </form>
  );
}

/** The highlighted passage, widened to whole words, or null when nothing in the text is highlighted. */
function highlighted(article: HTMLElement): Asked | null {
  const selection = getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  const words = [...article.querySelectorAll<HTMLElement>("[data-w]")].filter((w) => {
    const own = document.createRange();
    own.selectNodeContents(w.firstChild!);
    return range.compareBoundaryPoints(Range.END_TO_START, own) < 0 && range.compareBoundaryPoints(Range.START_TO_END, own) > 0;
  });
  const first = words[0]?.firstChild;
  const last = words.at(-1)?.firstChild;
  if (!first || !last) return null;
  selection.setBaseAndExtent(first, 0, last, last.textContent!.length);
  const box = selection.getRangeAt(0).getBoundingClientRect();
  const blocks = [...new Set(words.map((w) => w.closest("p")))];
  const query = words.map((w) => w.textContent).join(" ");
  return { query: words.length === 1 ? bare(query) : query, context: blocks.map((p) => p?.textContent ?? "").join("\n").slice(0, 2000), x: box.x + box.width / 2, top: Math.max(0, box.top), bottom: Math.min(innerHeight, box.bottom) };
}

/** Text sizes in rem, from compact to large. The choice stays on this device. */
const SIZES = [0.84, 0.92, 1, 1.08, 1.16, 1.28, 1.42];
const SPANS = [5, 10, 15, 20, 30];
function useKept(key: string, first: number, allowed: number[]) {
  const [v, setV] = useState(() => {
    const kept = Number(localStorage.getItem(key));
    return allowed.includes(kept) ? kept : first;
  });
  return [v, (n: number) => { localStorage.setItem(key, String(n)); setV(n); }] as const;
}

const drillable = (c: Card) => c.front !== "" && split(c.back).length <= MAX_SPOKEN_WORDS;

function Read({ r, media, reload }: { r: Resource; media: boolean; reload(): Promise<void> }) {
  const { notify } = useApp();
  const [shown, setShown] = useState(!media);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [offer, setOffer] = useState<Asked | null>(null);
  const [tip, setTip] = useState<{ card: Card; x: number; y: number } | null>(null);
  const [size, setSize] = useKept("vlot-text", 1.16, SIZES);
  const [span, setSpan] = useKept("vlot-span", 10, SPANS);
  const [sound, setSound] = useState(0);
  const tube = useTube();
  const audio = useRef<HTMLAudioElement>(null);
  const article = useRef<HTMLElement>(null);
  const pane = useRef<HTMLElement>(null);
  const picked = useRef<HTMLElement | null>(null);

  const time = r.youtubeId ? tube.time : sound;
  const blocks = useMemo(() => r.segments ?? r.text.split(/\n+/).map((p) => p.trim()).filter(Boolean).map((text) => ({ text, start: 0, end: 0 })), [r.segments, r.text]);
  const words = useMemo(() => blocks.flatMap((b) => split(b.text)), [blocks]);
  const bases = useMemo(() => blocks.reduce<number[]>((list, b) => [...list, list.at(-1)! + split(b.text).length], [0]), [blocks]);
  const times = useMemo(() => (r.segments ? timesOf(r.segments) : null), [r.segments]);
  const saved = useMemo(() => r.cards.filter((c) => c.sources.some((s) => s.id === r.id && s.saved)), [r.cards, r.id]);
  const suggested = useMemo(() => r.cards.filter((c) => !saved.includes(c)), [r.cards, saved]);
  const marks = useMemo(() => findMarks(words, saved, r.id), [words, saved, r.id]);
  const cardOf = (el: Element | null | undefined) => (el instanceof HTMLElement ? saved.find((c) => c.id === Number(el.dataset.card)) : undefined);

  const mark = (el: HTMLElement | null) => {
    picked.current?.classList.remove("picked");
    picked.current = el;
    el?.classList.add("picked");
  };
  const close = useCallback(() => {
    mark(null);
    setAsked(null);
  }, []);
  const open = (a: Asked | null) => {
    setOffer(null);
    setTip(null);
    if (a && a.query.length > MAX_PASSAGE) return notify(t("look.long"));
    setAsked(a);
  };
  const pick = (e: PointerEvent<HTMLElement>) => {
    const passage = highlighted(article.current!);
    if (passage) {
      mark(null);
      return open(passage);
    }
    const word = (e.target as HTMLElement).closest<HTMLElement>("[data-w]");
    const query = word && bare(word.textContent ?? "");
    if (!word || !query) return close();
    const block = word.closest("p")?.textContent ?? "";
    const box = word.getBoundingClientRect();
    mark(word);
    // The word itself can be saved, or the sentence around it, or both.
    const own = word.closest("mark");
    const around = own && own.textContent !== word.textContent ? own : own?.parentElement?.closest("mark");
    open({
      query, context: block.split(/(?<=[.!?])\s+/).find((s) => s.includes(query)) ?? block.slice(0, 400), x: box.x + box.width / 2, top: box.top, bottom: box.bottom,
      card: own && own !== around ? cardOf(own) : undefined, inside: cardOf(around),
    });
  };
  /** Hovering over a saved word shows what it means and brings it into view in the list. */
  const hover = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType !== "mouse") return;
    const el = (e.target as HTMLElement).closest("mark");
    const card = cardOf(el);
    if (!el || !card) return setTip(null);
    if (tip?.card.id === card.id) return;
    const box = (e.target as HTMLElement).getBoundingClientRect();
    setTip({ card, x: box.x + box.width / 2, y: box.top });
    const list = pane.current;
    const row = list?.querySelector<HTMLElement>(`[data-card="${card.id}"]`);
    if (list && row && list.scrollHeight > list.clientHeight) list.scrollTo({ top: row.offsetTop - list.clientHeight / 3, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  // On a phone a selection is made with handles and sends no tap, so a button offers the translation.
  useEffect(() => {
    if (!matchMedia("(pointer: coarse)").matches) return;
    let timer: number | undefined;
    const changed = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => setOffer(article.current && highlighted(article.current)), 350);
    };
    document.addEventListener("selectionchange", changed);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("selectionchange", changed);
    };
  }, []);

  const clip = async () => {
    const text = times ? lastWords(words, times, time, span, MAX_SAVED) : "";
    if (!text) return notify(t("clip.nothing"));
    try {
      const card = await api.clip(r.id, text);
      await reload();
      notify(t("clip.done"));
      pane.current?.querySelector(`[data-card="${card.id}"]`)?.scrollIntoView({ block: "nearest" });
    } catch (e) {
      notify(explain(e));
    }
  };
  const clipping = useRef(clip);
  clipping.current = clip;
  useEffect(() => {
    if (!times) return;
    const key = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "s" || e.metaKey || e.ctrlKey || e.altKey || e.repeat || (e.target as HTMLElement).closest("input, textarea, select")) return;
      e.preventDefault();
      void clipping.current();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [Boolean(times)]);

  const seek = (s: number) => {
    if (r.youtubeId) tube.seek(s);
    else if (audio.current) {
      audio.current.currentTime = s;
      void audio.current.play();
    }
  };
  const step = SIZES.indexOf(size);

  return (
    <div className="reader">
      <div className="reading">
        {(r.youtubeId || r.hasMedia) && (
          <div className={`player ${r.youtubeId ? "tube" : ""} ${shown ? "small" : ""}`}>
            {r.youtubeId && <Video key={tube.from?.n} id={r.youtubeId} from={tube.from} frame={tube.frame} onLoad={tube.onLoad} />}
            {r.hasMedia && <audio ref={audio} controls preload="metadata" src={`/api/resources/${r.id}/media`} onTimeUpdate={(e) => setSound(e.currentTarget.currentTime)} />}
            {times && (
              <div className="clip">
                <button className="btn main" disabled={time < 1} onClick={clip} aria-keyshortcuts="S"><Icon name="keep" />{t("clip.go", { n: span })}</button>
                <label><span className="sr">{t("clip.span")}</span>
                  <select value={span} onChange={(e) => setSpan(Number(e.target.value))}>{SPANS.map((n) => <option key={n} value={n}>{n} s</option>)}</select>
                </label>
                <small className="keys">{t("clip.key")}</small>
              </div>
            )}
          </div>
        )}
        {media && !shown && <p className="lead">{t("read.listenFirst")}</p>}
        {r.text && (
          <div className="tools">
            {media && <button className="btn small" onClick={() => setShown(!shown)}>{t(shown ? "read.hideText" : "read.showText")}</button>}
            {shown && <p className="hint">{t("read.hint")}</p>}
            {shown && (
              <div className="sizes" role="group" aria-label={t("read.size")}>
                <button className="round" disabled={step <= 0} aria-label={t("read.smaller")} title={t("read.smaller")} onClick={() => setSize(SIZES[step - 1]!)}><small>A</small></button>
                <button className="round" disabled={step >= SIZES.length - 1} aria-label={t("read.larger")} title={t("read.larger")} onClick={() => setSize(SIZES[step + 1]!)}><big>A</big></button>
              </div>
            )}
          </div>
        )}
        {shown && r.text && (
          <article ref={article} className="text" lang="nl" style={{ "--size": `${size}rem`, "--lead": 1.42 + step * 0.05 } as CSSProperties} onPointerUp={pick} onPointerOver={hover} onPointerLeave={() => setTip(null)}>
            {blocks.map((b, i) => r.segments ? (
              <div key={i} className={`spoken ${time > 0 && time >= b.start && time < b.end ? "now" : ""}`}>
                <button className="stamp" onClick={() => seek(b.start)} aria-label={`${t("listen")} ${clock(b.start)}`}>{clock(b.start)}</button>
                <Paragraph text={b.text} base={bases[i]!} marks={marks} />
              </div>
            ) : <Paragraph key={i} text={b.text} base={bases[i]!} marks={marks} />)}
          </article>
        )}
        {offer && !asked && <button className="btn main offer" onClick={() => open(offer)}>{t("look.translate")}</button>}
        {asked && <Meaning key={`${asked.query}|${asked.x}|${asked.top}`} asked={asked} resourceId={r.id} onSaved={reload} onClose={close} />}
        {tip && !asked && <p className="tip" role="tooltip" style={{ left: Math.min(Math.max(tip.x, 150), innerWidth - 150), top: tip.y }}>{tip.card.front || t("look.translating")}</p>}
        {r.status === "ready" && <a className="btn main big" href={`#/lesson/${r.id}/words`}>{t("read.toWords")}</a>}
      </div>
      <aside className="pane" ref={pane} aria-label={t("pane.title")}>
        {saved.length > 0
          ? <WordList title={<h2>{t("pane.title")} ({saved.length})</h2>} cards={saved} lit={tip?.card.id} onChange={reload} onRemove={(c) => api.forget(c.id, r.id)} />
          : <><h2>{t("pane.title")}</h2><p className="hint">{t(media ? "pane.emptyMedia" : "pane.empty")}</p></>}
        {suggested.length > 0 && (
          <details>
            <summary>{t("pane.suggested")} ({suggested.length})</summary>
            <WordList cards={suggested} onChange={reload} onRemove={(c) => api.forget(c.id)} onSave={(c) => api.saveCard(c.id, r.id)} />
          </details>
        )}
      </aside>
    </div>
  );
}

function Words({ r, reload }: { r: Resource; reload(): Promise<void> }) {
  const [drilling, setDrilling] = useState(false);
  if (!r.cards.length) return <p className="hint">{t(r.status === "ready" ? "words.known" : "words.none")}</p>;
  if (drilling) return <Drill cards={r.cards.filter(drillable)} onDone={() => go(`/lesson/${r.id}/talk`)} />;
  return (
    <div className="stack">
      <p className="lead">{t("words.intro")}</p>
      <div className="actions">
        <button className="btn main big" onClick={() => setDrilling(true)}><Icon name="mic" />{t("words.drill")}</button>
        <a className="btn big" href={`#/lesson/${r.id}/talk`}>{t("words.skip")}</a>
      </div>
      <WordList cards={r.cards} onChange={reload} onRemove={(c) => api.forget(c.id)} />
    </div>
  );
}

function TalkChoice({ r }: { r: Resource }) {
  const { status } = useApp();
  const [mode, setMode] = useState<Mode>("retell");
  const engine = status.engines.find((e) => e.id === status.activeEngine);
  if (r.status !== "ready") return null;
  return (
    <div className="stack">
      <fieldset className="choices modes">
        <legend className="sr">{t("tab.talk")}</legend>
        {(["retell", "discuss", "debate"] as const).map((m) => (
          <label key={m}><input type="radio" name="mode" checked={mode === m} onChange={() => setMode(m)} /><span><strong>{t(`mode.${m}`)}</strong> {t(`mode.${m}.sub`)}</span></label>
        ))}
      </fieldset>
      {mode === "debate" && r.prepared && <blockquote lang="nl">{r.prepared.debate.statement}</blockquote>}
      {engine ? (
        <>
          <button className="btn main big" onClick={() => { autoStart(); go(`/talk/${r.id}/${mode}`); }}><Icon name="mic" />{t("talk.go")}</button>
          <EngineLine />
        </>
      ) : <p className="notice"><span>{t("talk.none")}</span><a className="btn small" href="#/settings">{t("settings")}</a></p>}
    </div>
  );
}

/** Which voice will answer and what it costs. */
export function EngineLine() {
  const { status } = useApp();
  const e = status.engines.find((x) => x.id === status.activeEngine);
  if (!e) return null;
  const m = status.settings.minutes;
  return (
    <p className="hint">
      {t("talk.with", { e: t(`eng.${e.id}`) })}, {e.free ? t("talk.free") : t("talk.cost", { c: money(e.pricePerMinute * m), m })}.
      {!e.free && status.paidMinutesLeft !== null && <> {t("talk.left", { n: status.paidMinutesLeft })}.</>} {t("talk.phones")}
    </p>
  );
}
