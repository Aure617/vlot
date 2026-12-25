import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { MAX_PASSAGE, type Card, type Mode, type Resource, type Segment } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { explain, t } from "../i18n.ts";
import { clock, go, Icon, Loading, money, Page, Problem, SayButton, useApp, useLoad } from "../ui.tsx";
import { ExampleList, Meaning, type Asked } from "../Meaning.tsx";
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
  if (error) return <Page back="#/"><Problem error={error} onRetry={reload} /></Page>;
  if (!r) return <Page back="#/"><Loading /></Page>;

  const media = r.kind === "audio" || r.kind === "youtube";
  const tab: Tab = wanted === "words" || wanted === "talk" ? wanted : "read";
  const state = r.status === "importing" ? (r.progress > 0.02 ? t("st.transcribing", { n: Math.round(r.progress * 100) }) : t("st.importing")) : r.status === "preparing" ? t("st.preparing") : "";
  return (
    <Page back="#/" title={<span lang="nl">{r.title}</span>}>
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
        : tab === "read" ? <Read r={r} media={media} />
        : tab === "words" ? <Words r={r} reload={reload} />
        : <TalkChoice r={r} />}
    </Page>
  );
}

/** The player reloads to start somewhere else, so no YouTube script has to run inside the app. */
const Video = ({ id, from }: { id: string; from?: { at: number } | null }) => (
  <iframe className="video" src={`https://www.youtube-nocookie.com/embed/${id}?rel=0${from ? `&start=${Math.floor(from.at)}&autoplay=1` : ""}`} title="YouTube" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" referrerPolicy="strict-origin-when-cross-origin" />
);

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

const bare = (s: string) => s.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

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

function Read({ r, media }: { r: Resource; media: boolean }) {
  const [shown, setShown] = useState(!media);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [time, setTime] = useState(0);
  const [from, setFrom] = useState<{ at: number; n: number } | null>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const paragraphs = useMemo(() => r.text.split(/\n+/).map((p) => p.trim()).filter(Boolean), [r.text]);

  const article = useRef<HTMLElement>(null);
  const picked = useRef<HTMLElement | null>(null);
  const [offer, setOffer] = useState<Asked | null>(null);
  const { notify } = useApp();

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
    open({ query, context: block.split(/(?<=[.!?])\s+/).find((s) => s.includes(query)) ?? block.slice(0, 400), x: box.x + box.width / 2, top: box.top, bottom: box.bottom });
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

  return (
    <div className="reading">
      {r.youtubeId && <Video key={from?.n} id={r.youtubeId} from={from} />}
      {r.hasMedia && <audio ref={audio} controls preload="metadata" src={`/api/resources/${r.id}/media`} onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)} />}
      {media && !shown && <p className="lead">{t("read.listenFirst")}</p>}
      {media && r.text && <button className="btn small" onClick={() => setShown(!shown)}>{t(shown ? "read.hideText" : "read.showText")}</button>}
      {shown && r.text && (
        <>
          <p className="hint">{t("read.hint")}</p>
          <article ref={article} className="text" lang="nl" onPointerUp={pick}>
            {r.segments ? <Spoken segments={r.segments} time={r.youtubeId ? -1 : time} onSeek={(s) => {
              if (r.youtubeId) setFrom((f) => ({ at: s, n: (f?.n ?? 0) + 1 }));
              else if (audio.current) { audio.current.currentTime = s; void audio.current.play(); }
            }} />
              : paragraphs.map((p, i) => <p key={i}><Tappable text={p} /></p>)}
          </article>
        </>
      )}
      {offer && !asked && <button className="btn main offer" onClick={() => open(offer)}>{t("look.translate")}</button>}
      {asked && <Meaning key={`${asked.query}|${asked.x}|${asked.top}`} asked={asked} resourceId={r.id} onClose={close} />}
      {r.status === "ready" && <a className="btn main big" href={`#/lesson/${r.id}/words`}>{t("read.toWords")}</a>}
    </div>
  );
}

const Tappable = ({ text }: { text: string }) => text.split(/(\s+)/).map((w, i) => (/\S/.test(w) ? <span key={i} data-w="">{w}</span> : w));

const Spoken = ({ segments, time, onSeek }: { segments: Segment[]; time: number; onSeek(s: number): void }) => (
  <>{segments.map((s, i) => (
    <div key={i} className={`spoken ${time >= s.start && time < s.end ? "now" : ""}`}>
      <button className="stamp" onClick={() => onSeek(s.start)} aria-label={`${t("listen")} ${clock(s.start)}`}>{clock(s.start)}</button>
      <p><Tappable text={s.text} /></p>
    </div>
  ))}</>
);

function Words({ r, reload }: { r: Resource; reload(): void }) {
  const [drilling, setDrilling] = useState(false);
  const { notify } = useApp();
  if (!r.cards.length) return <p className="hint">{t("words.none")}</p>;
  if (drilling) return <Drill cards={r.cards} onDone={() => go(`/lesson/${r.id}/talk`)} />;
  return (
    <div className="stack">
      <p className="lead">{t("words.intro")}</p>
      <div className="actions">
        <button className="btn main big" onClick={() => setDrilling(true)}><Icon name="mic" />{t("words.drill")}</button>
        <a className="btn big" href={`#/lesson/${r.id}/talk`}>{t("words.skip")}</a>
      </div>
      <ul className="wordlist">
        {r.cards.map((c) => (
          <WordRow key={c.id} c={c} onRemove={async () => { await api.forget(c.id).catch((e) => notify(explain(e))); reload(); }} />
        ))}
      </ul>
    </div>
  );
}

function WordRow({ c, onRemove }: { c: Card; onRemove(): void }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <SayButton text={c.back} quiet />
      <div>
        <p><strong lang="nl">{c.back}</strong> <span>{c.front}</span></p>
        {c.example && <p className="example"><span lang="nl">{c.example}</span><small>{c.exampleTranslation}</small></p>}
        {c.note && <p className="hint">{c.note}</p>}
        <button className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{t(open ? "look.less" : "look.more")}</button>
        {open && <ExampleList term={c.back} translation={c.front} />}
      </div>
      <button className="round" aria-label={`${t("remove")}: ${c.back}`} title={t("remove")} onClick={onRemove}><Icon name="trash" /></button>
    </li>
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
