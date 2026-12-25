import { useEffect, useRef, useState } from "react";
import type { Episode, PodcastFound, ResourceSummary, Suggestion } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { explain, t, type Key } from "../i18n.ts";
import { clock, go, Icon, Loading, longDate, Page, Problem, shortDate, useApp, useLoad } from "../ui.tsx";

const countWords = (s: string) => (s.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;
const isLink = (s: string) => /^https?:\/\/\S+$/i.test(s.trim());

export function Home() {
  const { status } = useApp();
  const list = useLoad(api.resources, []);
  const news = useLoad(api.suggestions, []);
  const busy = list.data?.some((r) => r.status === "importing" || r.status === "preparing");
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => void list.reload(), 2000);
    return () => clearInterval(timer);
  }, [busy, list.reload]);
  const known = new Set(list.data?.map((r) => r.url));

  return (
    <Page>
      <header className="hello">
        <p className="date">{longDate()}</p>
        <h1>{t("hello.what")}</h1>
      </header>
      {!status.activeEngine && <p className="notice"><span>{t("talk.none")}</span><a className="btn small" href="#/settings">{t("settings")}</a></p>}
      <Add />
      <div className="shortcuts">
        <a className="shortcut chat" href="#/talk/0/chat"><Icon name="mic" /><span><strong>{t("chat.title")}</strong><small>{t("chat.sub")}</small></span></a>
        {status.dueCards > 0
          ? <a className="shortcut" href="#/review"><Icon name="review" /><span><strong>{t("due.title", { n: status.dueCards })}</strong><small>{t("due.sub", { m: Math.max(1, Math.ceil(status.dueCards / 5)) })}</small></span></a>
          : <p className="shortcut idle"><Icon name="check" /><span><strong>{t("due.none")}</strong></span></p>}
      </div>
      {list.error ? <Problem error={list.error} onRetry={list.reload} /> : null}
      {list.data && list.data.length > 0 && (
        <section><h2>{t("mine.title")}</h2><ul className="rows">{list.data.map((r) => <Mine key={r.id} r={r} onChange={list.reload} />)}</ul></section>
      )}
      <section>
        <h2>{t("news.title")}</h2>
        {!news.data && !news.error && <Loading />}
        {news.error ? <Problem error={news.error} onRetry={news.reload} /> : null}
        {news.data && news.data.failed.length > 0 && <p className="hint">{t("news.failed")}</p>}
        {news.data?.items.length === 0 && <p className="hint">{t("news.none")}</p>}
        <ul className="news">{news.data?.items.filter((s) => !known.has(s.url)).slice(0, 9).map((s) => <News key={s.url} s={s} />)}</ul>
      </section>
    </Page>
  );
}

function News({ s }: { s: Suggestion }) {
  const { notify } = useApp();
  const [busy, setBusy] = useState(false);
  const [broken, setBroken] = useState(false);
  return (
    <li>
      <button className="story" disabled={busy} onClick={async () => {
        setBusy(true);
        try {
          go(`/lesson/${(await api.add({ url: s.url })).id}`);
        } catch (e) {
          notify(explain(e));
          setBusy(false);
        }
      }}>
        {s.image && !broken && <img src={s.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />}
        <strong lang="nl">{s.title}</strong>
        <small>{s.source}{s.date ? ` · ${shortDate(s.date)}` : ""}</small>
      </button>
    </li>
  );
}

function Mine({ r, onChange }: { r: ResourceSummary; onChange(): void }) {
  const busy = r.status === "importing" || r.status === "preparing";
  const { notify } = useApp();
  const state = r.status === "preparing" ? t("st.preparing")
    : r.status === "importing" ? (r.progress > 0.02 ? t("st.transcribing", { n: Math.round(r.progress * 100) }) : t("st.importing"))
    : r.status === "error" ? t("st.error")
    : [r.source || t(`kind.${r.kind}` as Key), r.duration ? clock(r.duration) : t("words", { n: r.words }), r.sessions ? t("talked", { n: r.sessions }) : ""].filter(Boolean).join(" · ");
  return (
    <li className="mine">
      <a className="row" href={`#/lesson/${r.id}`}>
        <span className="row-main"><strong lang="nl">{r.title}</strong><small className={r.status === "error" ? "warn" : ""}>{busy && <span className="pulse" aria-hidden="true" />}{state}</small></span>
        <Icon name="more" />
      </a>
      <button className="round" aria-label={`${t("remove")}: ${r.title}`} title={t("remove")} onClick={async () => {
        if (!confirm(`${t("remove")} : ${r.title} ?`)) return;
        await api.remove(r.id).catch((e) => notify(explain(e)));
        onChange();
      }}><Icon name="trash" /></button>
    </li>
  );
}

function Add() {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [over, setOver] = useState(false);
  const [found, setFound] = useState<Exclude<PodcastFound, { kind: "episode" }> | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const link = isLink(value);
  const words = countWords(value);

  const run = async (work: () => Promise<{ id: number } | null>) => {
    setBusy(true);
    setError(null);
    try {
      const made = await work();
      if (made) go(`/lesson/${made.id}`);
    } catch (e) {
      setError(e);
    }
    setBusy(false);
  };
  const addEpisode = (e: Episode, source: string) => api.add({ audio: e.url, title: e.title, source });
  const look = async (q: string) => {
    const podcast = await api.podcast(q);
    if (podcast.kind === "episode") return addEpisode(podcast.episode, podcast.show);
    setFound(podcast);
    return null;
  };
  const submit = () => run(async () => {
    const v = value.trim();
    setFound(null);
    // A few words can only be the name of a podcast.
    if (!link) return words < 30 ? look(v) : api.add({ text: v, title: "" });
    if (/^https?:\/\/([\w-]+\.)*(podcasts\.apple|spotify)\.com\//i.test(v)) return look(v);
    // Podcast feeds look like any other link, so a quick try decides.
    if (/rss|feed|podcast|\.xml/i.test(v)) {
      const feed = await look(v).then(() => true, () => false);
      if (feed) return null;
    }
    return api.add({ url: v });
  });

  return (
    <section
      className={`add ${over ? "over" : ""}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const f = e.dataTransfer.files[0];
        if (f) void run(() => api.upload(f));
      }}
    >
      <form onSubmit={(e) => { e.preventDefault(); if (value.trim()) void submit(); }}>
        <label htmlFor="add">{t("add.label")}</label>
        <div className="add-line">
          <textarea id="add" rows={value.length > 200 || value.includes("\n") ? 6 : 1} value={value} placeholder={over ? t("add.drop") : t("add.placeholder")}
            onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (link || e.metaKey || e.ctrlKey)) { e.preventDefault(); void submit(); } }} />
          <button className="btn main" disabled={busy || !value.trim()}>{busy ? t("st.importing") : t(value.trim() && !link && words < 30 ? "add.search" : "add.go")}</button>
        </div>
        {value.trim() && !link && <p className="hint">{words < 30 ? t("add.searchHint") : t("add.textHint", { n: words })}</p>}
        <button type="button" className="link" disabled={busy} onClick={() => file.current?.click()}><Icon name="file" />{t("add.file")}</button>
        <input ref={file} type="file" accept="audio/*,video/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void run(() => api.upload(f)); e.target.value = ""; }} />
      </form>
      {error ? <Problem error={error} /> : null}
      {found?.kind === "shows" && (
        <div className="episodes">
          <h2>{t("add.shows")}</h2>
          <ul className="rows">{found.shows.map((s) => (
            <li key={s.feed}><button className="row" disabled={busy} onClick={() => run(() => look(s.feed))}>
              <span className="row-main"><strong lang="nl">{s.title}</strong><small>{s.author}</small></span><Icon name="more" />
            </button></li>
          ))}</ul>
          <button className="btn small" onClick={() => setFound(null)}>{t("cancel")}</button>
        </div>
      )}
      {found?.kind === "show" && (
        <div className="episodes">
          <h2>{found.title}</h2>
          <p className="hint">{t("add.pick")}</p>
          <ul className="rows">{found.episodes.map((e) => (
            <li key={e.url}><button className="row" disabled={busy} onClick={() => run(() => addEpisode(e, found.title))}>
              <span className="row-main"><strong lang="nl">{e.title}</strong><small>{[e.date && shortDate(e.date), /^\d+$/.test(e.duration) ? clock(Number(e.duration)) : e.duration].filter(Boolean).join(" · ")}</small></span><Icon name="more" />
            </button></li>
          ))}</ul>
          <button className="btn small" onClick={() => setFound(null)}>{t("cancel")}</button>
        </div>
      )}
    </section>
  );
}
