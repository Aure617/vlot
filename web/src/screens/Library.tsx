/** Everything he has read or listened to, with where it came from and what he kept from it. */
import { useEffect, useMemo, useState } from "react";
import type { ResourceSummary } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { explain, t, type Key } from "../i18n.ts";
import { clock, Icon, Loading, longDay, Page, Problem, useApp, useLoad } from "../ui.tsx";
import { kindIcon } from "../Words.tsx";

const busyNow = (r: ResourceSummary) => r.status === "importing" || r.status === "preparing";

/** All imported material, refreshed while something is still on its way. */
export function useLibrary() {
  const list = useLoad(api.resources, []);
  const busy = list.data?.some(busyNow);
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => void list.reload(), 2000);
    return () => clearInterval(timer);
  }, [busy, list.reload]);
  return list;
}

export const sizeOf = (r: ResourceSummary) => (r.duration ? clock(r.duration) : r.words ? t("words", { n: r.words }) : "");

/** What is happening to it, or nothing when it is simply ready. */
export function State({ r }: { r: ResourceSummary }) {
  if (r.status === "error") return <span className="warn">{t("st.error")}</span>;
  if (!busyNow(r)) return null;
  return <span><span className="pulse" aria-hidden="true" />{r.status === "preparing" ? t("st.preparing") : r.progress > 0.02 ? t("st.transcribing", { n: Math.round(r.progress * 100) }) : t("st.importing")}</span>;
}

export function RemoveButton({ r, onChange }: { r: ResourceSummary; onChange(): void }) {
  const { notify } = useApp();
  return (
    <button className="round" aria-label={`${t("remove")}: ${r.title}`} title={t("remove")} onClick={async () => {
      if (!confirm(`${t("remove")} : ${r.title} ?${r.saves ? `\n${t("lib.keepWords")}` : ""}`)) return;
      await api.remove(r.id).catch((e) => notify(explain(e)));
      onChange();
    }}><Icon name="trash" /></button>
  );
}

const SORTS = {
  date: (a: ResourceSummary, b: ResourceSummary) => b.createdAt.localeCompare(a.createdAt),
  title: (a: ResourceSummary, b: ResourceSummary) => a.title.localeCompare(b.title, "nl"),
  source: (a: ResourceSummary, b: ResourceSummary) => a.source.localeCompare(b.source, "nl") || b.createdAt.localeCompare(a.createdAt),
  saves: (a: ResourceSummary, b: ResourceSummary) => b.saves - a.saves || b.createdAt.localeCompare(a.createdAt),
};
type Sort = keyof typeof SORTS;

export function Library() {
  const list = useLibrary();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const [sort, setSort] = useState<Sort>("date");
  const kinds = useMemo(() => [...new Set(list.data?.map((r) => r.kind))], [list.data]);
  const wanted = query.trim().toLowerCase();
  const shown = (list.data ?? []).filter((r) => (!kind || r.kind === kind) && (!wanted || `${r.title} ${r.source}`.toLowerCase().includes(wanted))).sort(SORTS[sort]);

  return (
    <Page title={t("library")} size="broad">
      {list.error ? <Problem error={list.error} onRetry={list.reload} /> : null}
      {!list.data && !list.error && <Loading />}
      {list.data?.length === 0 && <><p className="lead">{t("lib.empty")}</p><a className="btn main" href="#/">{t("lib.add")}</a></>}
      {list.data && list.data.length > 0 && (
        <>
          <div className="filters">
            <label className="search"><span className="sr">{t("lib.search")}</span><Icon name="search" /><input type="search" value={query} placeholder={t("lib.search")} onChange={(e) => setQuery(e.target.value)} /></label>
            <label><span>{t("lib.type")}</span><select value={kind} onChange={(e) => setKind(e.target.value)}><option value="">{t("all")}</option>{kinds.map((k) => <option key={k} value={k}>{t(`kind.${k}` as Key)}</option>)}</select></label>
            <label><span>{t("sort")}</span><select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>{Object.keys(SORTS).map((s) => <option key={s} value={s}>{t(`lib.by.${s}` as Key)}</option>)}</select></label>
          </div>
          {shown.length === 0 && <p className="hint">{t("nothing")}</p>}
          {shown.length > 0 && (
            <table className="library">
              <thead><tr><th>{t("lib.title")}</th><th>{t("lib.source")}</th><th>{t("lib.type")}</th><th>{t("lib.date")}</th><th className="num">{t("lib.saves")}</th><th><span className="sr">{t("remove")}</span></th></tr></thead>
              <tbody>{shown.map((r) => (
                <tr key={r.id}>
                  <th scope="row"><a href={`#/lesson/${r.id}`} lang="nl">{r.title}</a><small>{r.status === "ready" ? [sizeOf(r), r.sessions ? t("talked", { n: r.sessions }) : ""].filter(Boolean).join(" · ") : <State r={r} />}</small></th>
                  <td data-label={t("lib.source")}>{r.source || "–"}</td>
                  <td data-label={t("lib.type")}><span className="type"><Icon name={kindIcon(r.kind)} />{t(`kind.${r.kind}` as Key)}</span></td>
                  <td data-label={t("lib.date")}>{longDay(r.createdAt)}</td>
                  <td data-label={t("lib.saves")} className="num">{r.saves}</td>
                  <td className="last"><RemoveButton r={r} onChange={list.reload} /></td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </>
      )}
    </Page>
  );
}
