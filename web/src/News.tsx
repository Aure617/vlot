/** What is new, one block per source, so it is always clear who says it and whether it is to read, hear or watch. */
import { useState } from "react";
import type { ResourceSummary, Source, Suggestion } from "../../shared/types.ts";
import { api } from "./api.ts";
import { explain, t, type Key } from "./i18n.ts";
import { Face, nameOf } from "./Sources.tsx";
import { clock, go, Icon, Loading, Problem, shortDate, useApp, useLoad } from "./ui.tsx";

export function News({ known }: { known: Map<string, ResourceSummary> }) {
  const { status } = useApp();
  const { sources } = status.settings;
  const [only, setOnly] = useState("");
  const one = sources.find((s) => s.feed === only);
  return (
    <section className="news">
      <div className="section-head"><h2>{t("news.title")}</h2><a href="#/settings">{t("news.manage")}</a></div>
      {sources.length === 0 && <p className="hint">{t("news.empty")}</p>}
      {sources.length > 1 && (
        <div className="picks" role="group" aria-label={t("lib.source")}>
          <button aria-pressed={!one} onClick={() => setOnly("")}>{t("all")}</button>
          {sources.map((s) => <button key={s.feed} aria-pressed={only === s.feed} onClick={() => setOnly(s.feed)}>{nameOf(s)}</button>)}
        </div>
      )}
      {sources.map((s) => <Block key={s.feed} source={s} hidden={Boolean(one) && one !== s} whole={one === s} known={known} />)}
    </section>
  );
}

const FEW = 3;

function Block({ source, hidden, whole, known }: { source: Source; hidden: boolean; whole: boolean; known: Map<string, ResourceSummary> }) {
  const news = useLoad(() => api.news(source.feed), [source.feed]);
  const [more, setMore] = useState(false);
  const s = news.data?.source ?? source;
  const items = news.data?.items ?? [];
  const shown = whole || more ? items : items.slice(0, FEW);
  return (
    <section className="block" hidden={hidden} aria-label={nameOf(s)}>
      <header><Face kind={s.kind} image={s.image} /><h3>{nameOf(s)}</h3><span className="type">{t(`src.${s.kind}` as Key)}</span></header>
      {!news.data && !news.error && <Loading />}
      {news.error ? <Problem error={news.error} onRetry={news.reload} /> : news.data?.error ? <Problem error={news.data.error} onRetry={news.reload} /> : null}
      {news.data && !news.data.error && items.length === 0 && <p className="hint">{t("news.none")}</p>}
      <ul>{shown.map((i) => <Item key={i.audio ?? i.url} item={i} source={s} mine={known.get(i.audio ?? i.url)} />)}</ul>
      {!whole && items.length > FEW && <button className="link" aria-expanded={more} onClick={() => setMore(!more)}>{more ? t("less") : t("news.more", { n: items.length - FEW })}</button>}
    </section>
  );
}

const lengthOf = (d: string) => (/^\d+$/.test(d) ? clock(Number(d)) : d.replace(/^00:/, ""));

function Item({ item, source, mine }: { item: Suggestion; source: Source; mine?: ResourceSummary }) {
  const { notify } = useApp();
  const [busy, setBusy] = useState(false);
  const [broken, setBroken] = useState(false);
  const open = async () => {
    if (mine) return go(`/lesson/${mine.id}`);
    setBusy(true);
    try {
      // An episode is its sound, not the page that announces it.
      go(`/lesson/${(await api.add(item.audio ? { audio: item.audio, title: item.title, source: nameOf(source) } : { url: item.url, title: item.title, source: nameOf(source) })).id}`);
    } catch (e) {
      notify(explain(e));
      setBusy(false);
    }
  };
  // Every episode of a podcast usually carries the same picture, and the block shows it already.
  const picture = source.kind !== "podcast" && item.image && !broken;
  return (
    <li>
      <button className="story" disabled={busy} onClick={open}>
        {picture && <img src={item.image!} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />}
        <span className="story-text">
          <strong lang="nl">{item.title}</strong>
          <small>{[item.date && shortDate(item.date), item.duration && lengthOf(item.duration)].filter(Boolean).join(" · ")}{mine && <span className="kept"><Icon name="check" />{t("news.mine")}</span>}</small>
        </span>
        <span className="verb-do"><Icon name={source.kind === "news" ? "article" : "play"} />{t(busy ? "st.importing" : `news.${source.kind}` as Key)}</span>
      </button>
    </li>
  );
}
