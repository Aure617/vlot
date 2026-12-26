/** Every word and sentence he saved, from all his material, with a quiz drawn from it at random. */
import { useMemo, useState } from "react";
import { MAX_SPOKEN_WORDS, type Card } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { t, type Key } from "../i18n.ts";
import { Icon, Loading, Page, Problem, useApp, useLoad } from "../ui.tsx";
import { kindOf, WordList } from "../Words.tsx";
import { Drill } from "./Drill.tsx";

const bare = (s: string) => s.replace(/^(de|het|een|zich)\s+/i, "");
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

const SORTS: Record<string, (a: Card, b: Card) => number> = {
  date: (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id,
  dutch: (a, b) => bare(a.back).localeCompare(bare(b.back), "nl"),
  meaning: (a, b) => a.front.localeCompare(b.front),
  source: (a, b) => (a.sources[0]?.title ?? "\uffff").localeCompare(b.sources[0]?.title ?? "\uffff", "nl") || b.createdAt.localeCompare(a.createdAt),
  hard: (a, b) => b.lapses - a.lapses || a.interval - b.interval,
};
const FILTERS: Record<string, (c: Card) => boolean> = {
  word: (c) => kindOf(c) === "word",
  sentence: (c) => kindOf(c) === "sentence",
  de: (c) => c.grammar.article === "de",
  het: (c) => c.grammar.article === "het",
  verb: (c) => c.grammar.verb !== null,
  irregular: (c) => c.grammar.verb?.regular === false,
};
const PAGE = 60;

const shuffled = <T,>(list: T[]) => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
};

export function Thesaurus() {
  const { refresh } = useApp();
  const all = useLoad(api.cards, []);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState("date");
  const [suggested, setSuggested] = useState(false);
  const [most, setMost] = useState(PAGE);
  const [n, setN] = useState(10);
  const [quiz, setQuiz] = useState<Card[] | null>(null);

  const words = useMemo(() => (all.data ?? []).filter((c) => c.kind === "word"), [all.data]);
  const saved = words.filter((c) => c.saved);
  const mine = suggested ? words : saved;
  const wanted = fold(query.trim());
  const shown = useMemo(() => mine
    .filter((c) => (!filter || FILTERS[filter]!(c)) && (!wanted || fold(`${c.back} ${c.front} ${c.sources.map((s) => `${s.title} ${s.source}`).join(" ")}`).includes(wanted)))
    .sort(SORTS[sort]), [all.data, suggested, filter, wanted, sort]);
  // Only what has a translation and fits in one breath can be asked aloud.
  const pool = mine.filter((c) => c.front && c.back.split(/\s+/).length <= MAX_SPOKEN_WORDS);
  const reload = () => void Promise.all([all.reload(), refresh()]);

  if (quiz) return <Page title={t("quiz")}><Drill cards={quiz} practice onProgress={refresh} onDone={() => { setQuiz(null); reload(); }} /></Page>;
  const others = words.length - saved.length;
  return (
    <Page title={t("thesaurus")}>
      {all.error ? <Problem error={all.error} onRetry={all.reload} /> : null}
      {!all.data && !all.error && <Loading />}
      {all.data && (
        <>
          {pool.length > 0 && (
            <section className="quiz">
              <h2>{t("quiz.title")}</h2>
              <p className="hint">{t("quiz.sub", { n: pool.length })}</p>
              <form className="actions" onSubmit={(e) => { e.preventDefault(); setQuiz(shuffled(pool).slice(0, n)); }}>
                <label className="count-field"><span>{t("quiz.count")}</span><input type="number" min={1} max={pool.length} value={Math.min(n, pool.length) || ""} onChange={(e) => setN(Math.max(0, Math.floor(Number(e.target.value))))} required /></label>
                <button className="btn main"><Icon name="mic" />{t("quiz.go")}</button>
              </form>
            </section>
          )}
          {saved.length === 0 && <p className="lead">{t("th.empty")}</p>}
          {words.length > 0 && (
            <section>
              <div className="filters">
                <label className="search"><span className="sr">{t("th.search")}</span><Icon name="search" /><input type="search" value={query} placeholder={t("th.search")} onChange={(e) => { setQuery(e.target.value); setMost(PAGE); }} /></label>
                <label><span>{t("th.show")}</span><select value={filter} onChange={(e) => { setFilter(e.target.value); setMost(PAGE); }}><option value="">{t("all")}</option>{Object.keys(FILTERS).map((f) => <option key={f} value={f}>{t(`th.${f}` as Key)}</option>)}</select></label>
                <label><span>{t("sort")}</span><select value={sort} onChange={(e) => setSort(e.target.value)}>{Object.keys(SORTS).map((s) => <option key={s} value={s}>{t(`th.by.${s}` as Key)}</option>)}</select></label>
              </div>
              {others > 0 && <label className="check"><input type="checkbox" checked={suggested} onChange={(e) => setSuggested(e.target.checked)} />{t("th.suggested", { n: others })}</label>}
              {shown.length > 0
                ? <WordList title={<p className="hint" role="status">{t("th.count", { n: shown.length })}</p>} cards={shown.slice(0, most)} sources onChange={reload} onRemove={(c) => api.forget(c.id)} />
                : mine.length > 0 && <p className="hint">{t("nothing")}</p>}
              {shown.length > most && <button className="btn" onClick={() => setMost(most + PAGE)}>{t("more")}</button>}
            </section>
          )}
        </>
      )}
    </Page>
  );
}
