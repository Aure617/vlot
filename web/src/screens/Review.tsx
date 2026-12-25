import { useState } from "react";
import type { Card } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { explain, t } from "../i18n.ts";
import { go, Icon, Loading, Page, Problem, SayButton, useApp, useLoad } from "../ui.tsx";
import { Drill } from "./Drill.tsx";

export function Review() {
  const { refresh } = useApp();
  const due = useLoad(api.due, []);
  const all = useLoad(api.cards, []);
  const [started, setStarted] = useState<Card[] | null>(null);
  if (started) return <Page title={t("review")}><Drill cards={started} onProgress={refresh} onDone={() => { setStarted(null); void refresh(); go("/"); }} /></Page>;
  const n = due.data?.length ?? 0;
  return (
    <Page title={n ? t("rev.title") : t("review")}>
      {due.error ? <Problem error={due.error} onRetry={due.reload} /> : !due.data ? <Loading /> : n ? (
        <div className="stack">
          <p className="lead">{t("due.sub", { m: Math.max(1, Math.ceil(n / 5)) })}</p>
          <button className="btn main big" onClick={() => setStarted(due.data!.slice(0, 20))}><Icon name="mic" />{t("start")} ({Math.min(n, 20)})</button>
        </div>
      ) : <p className="lead">{all.data?.length ? t("due.none") : t("rev.empty")}</p>}
      {all.data && all.data.length > 0 && (
        <section>
          <h2>{t("rev.all")}</h2>
          <List title={t("rev.mistakes")} cards={all.data.filter((c) => c.kind === "mistake")} reload={() => { void all.reload(); void due.reload(); }} />
          <List title={t("rev.words")} cards={all.data.filter((c) => c.kind === "word")} reload={() => { void all.reload(); void due.reload(); }} />
        </section>
      )}
    </Page>
  );
}

function List({ title, cards, reload }: { title: string; cards: Card[]; reload(): void }) {
  const { notify } = useApp();
  if (!cards.length) return null;
  const when = (c: Card) => {
    if (!c.due) return "";
    if (Date.parse(c.due) <= Date.now()) return t("rev.dueNow");
    const days = Math.round((new Date(c.due).setHours(12) - new Date().setHours(12)) / 86_400_000);
    return days <= 1 ? t("rev.tomorrow") : t("rev.in", { n: days });
  };
  return (
    <details>
      <summary>{title} ({cards.length})</summary>
      <ul className="wordlist">
        {cards.map((c) => (
          <li key={c.id}>
            <SayButton text={c.back} quiet />
            <div><p><strong lang="nl">{c.back}</strong> <span lang={c.kind === "mistake" ? "nl" : undefined}>{c.kind === "mistake" ? <s>{c.front}</s> : c.front}</span></p><small>{when(c)}</small></div>
            <button className="round" aria-label={`${t("remove")}: ${c.back}`} title={t("remove")} onClick={async () => { await api.forget(c.id).catch((e) => notify(explain(e))); reload(); }}><Icon name="trash" /></button>
          </li>
        ))}
      </ul>
    </details>
  );
}
