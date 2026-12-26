/** The news sites, podcasts and channels he follows: managed in the settings, read on the first page. */
import { useState } from "react";
import type { Show, Source, SourceKind } from "../../shared/types.ts";
import { api } from "./api.ts";
import { explain, t, type Key } from "./i18n.ts";
import { Icon, Problem, useApp } from "./ui.tsx";
import { kindIcon } from "./Words.tsx";

const siteOf = (s: Source) => (URL.canParse(s.feed) ? new URL(s.feed).hostname.replace(/^www\./, "") : s.feed);
export const nameOf = (s: Source) => s.title || siteOf(s);

/** The picture of a podcast or channel, or a sign for what kind of source it is. */
export function Face({ kind, image }: { kind: SourceKind; image: string | null }) {
  const [broken, setBroken] = useState(false);
  return image && !broken
    ? <img className="face" src={image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
    : <span className={`face ${kind}`}><Icon name={kindIcon(kind)} /></span>;
}

export function Sources() {
  const { status, setStatus, notify } = useApp();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [shows, setShows] = useState<Show[] | null>(null);
  const add = async (query: string) => {
    setBusy(true);
    setError(null);
    try {
      const found = await api.follow(query);
      setShows(found.shows);
      if (!found.shows) {
        setStatus(found.status);
        setValue("");
        notify(t("src.added"));
      }
    } catch (e) {
      setError(e);
    }
    setBusy(false);
  };
  return (
    <div className="stack">
      <ul className="sources">{status.settings.sources.map((s) => (
        <li key={s.feed}>
          <Face kind={s.kind} image={s.image} />
          <span className="row-main"><strong>{nameOf(s)}</strong><small>{t(`src.${s.kind}` as Key)}</small></span>
          <button className="round" aria-label={`${t("remove")}: ${nameOf(s)}`} title={t("remove")} onClick={() => api.unfollow(s.feed).then(setStatus, (e) => notify(explain(e)))}><Icon name="trash" /></button>
        </li>
      ))}</ul>
      <form className="field" onSubmit={(e) => { e.preventDefault(); if (value.trim()) void add(value.trim()); }}>
        <label htmlFor="source">{t("src.add")}</label>
        <div className="add-line">
          <input id="source" value={value} placeholder={t("src.placeholder")} spellCheck={false} autoCapitalize="off" onChange={(e) => { setValue(e.target.value); setShows(null); setError(null); }} />
          <button className="btn main" disabled={busy || !value.trim()}>{t(busy ? "look.wait" : "add.go")}</button>
        </div>
        <p className="hint">{t("src.hint")}</p>
      </form>
      {error ? <Problem error={error} /> : null}
      {shows && (
        <div className="episodes">
          <h3>{t("add.shows")}</h3>
          <ul className="rows">{shows.map((s) => (
            <li key={s.feed}><button className="row" disabled={busy} onClick={() => add(s.feed)}><Face kind="podcast" image={s.image} /><span className="row-main"><strong lang="nl">{s.title}</strong><small>{s.author}</small></span><Icon name="plus" /></button></li>
          ))}</ul>
          <button className="btn small" onClick={() => setShows(null)}>{t("cancel")}</button>
        </div>
      )}
    </div>
  );
}
