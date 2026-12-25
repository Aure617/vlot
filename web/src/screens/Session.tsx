import { useCallback, useEffect, useState } from "react";
import type { Mistake, Session } from "../../../shared/types.ts";
import { api, replay, type Heard } from "../api.ts";
import { explain, t } from "../i18n.ts";
import { clock, Icon, Loading, mistakeKind, modeName, Page, Problem, SayButton, shortDate, useApp, useLoad, VoiceBar } from "../ui.tsx";
import { SpeakButton, useSpoken } from "./Drill.tsx";

export function SessionScreen({ id }: { id: number }) {
  const { data: s, error, reload } = useLoad(() => api.session(id), [id]);
  const { refresh } = useApp();
  const waiting = s?.status === "analysing" || s?.status === "talking";
  useEffect(() => {
    if (!waiting) return void refresh();
    const timer = setInterval(() => void reload(), 1500);
    return () => clearInterval(timer);
  }, [waiting, reload, refresh]);

  if (error) return <Page back="#/"><Problem error={error} onRetry={reload} /></Page>;
  if (!s) return <Page back="#/"><Loading /></Page>;
  const f = s.feedback;
  const again = s.resourceId ? `#/lesson/${s.resourceId}/talk` : "#/talk/0/chat";
  return (
    <Page back="#/" title={t("fb.title")}>
      <p className="meta">{s.resourceTitle ? <span lang="nl">{s.resourceTitle}</span> : null}{s.resourceTitle ? " · " : ""}{modeName(s.mode)} · {shortDate(s.startedAt)}</p>
      {waiting && <div className="waiting"><Loading text={t("fb.wait")} /><p className="hint">{t("fb.waitSub")}</p></div>}
      {s.status === "empty" && <p className="lead">{t("fb.empty")}</p>}
      {s.status === "error" && <Problem error={{ code: "text", detail: s.error }} onRetry={async () => { await api.retrySession(id).catch(() => {}); await reload(); }} />}
      {s.yourSeconds > 0 && (
        <section className="tally">
          <p><strong>{clock(s.yourSeconds)}</strong> {t("fb.spoke")}</p>
          {s.partnerSeconds > 0 && <VoiceBar yours={s.yourSeconds} partner={s.partnerSeconds} />}
        </section>
      )}
      {f && (
        <>
          {f.praise && <p className="praise">{f.praise}</p>}
          <section>
            <h2>{t("fb.top")}</h2>
            {f.mistakes.length === 0 ? <p>{t("fb.none")}</p> : <p className="hint">{t("fb.redoAll")}</p>}
            {f.mistakes.slice(0, 3).map((m, i) => <Fix key={i} m={m} s={s} />)}
          </section>
          {f.mistakes.length > 3 && <details><summary>{t("fb.more")} ({f.mistakes.length - 3})</summary>{f.mistakes.slice(3).map((m, i) => <Fix key={i} m={m} s={s} />)}</details>}
          {f.upgrades.length > 0 && (
            <section><h2>{t("fb.natural")}</h2><ul className="upgrades">{f.upgrades.map((u, i) => (
              <li key={i}><p lang="nl" className="said-before">{u.said}</p><p lang="nl" className="back">{u.better} <SayButton text={u.better} quiet /></p><p className="hint">{u.why}</p></li>
            ))}</ul></section>
          )}
          {f.focus && <section className="focus"><h2>{t("fb.next")}</h2><p>{f.focus}</p></section>}
          {f.wordsUsed.length + f.wordsMissed.length > 0 && (
            <section><h2>{t("fb.words")}</h2>
              <Chips label={t("fb.used")} list={f.wordsUsed} lit /><Chips label={t("fb.missed")} list={f.wordsMissed} />
            </section>
          )}
          {s.mode === "retell" && f.covered.length + f.missed.length > 0 && (
            <details><summary>{t("fb.covered")} ({f.covered.length}/{f.covered.length + f.missed.length})</summary>
              <ul className="points" lang="nl">{f.covered.map((p) => <li key={p} className="done"><Icon name="check" />{p}</li>)}{f.missed.map((p) => <li key={p}><span aria-hidden="true">·</span>{p}</li>)}</ul>
            </details>
          )}
        </>
      )}
      {s.turns.length > 0 && !waiting && <details><summary>{t("fb.transcript")}</summary><Transcript s={s} /></details>}
      {!waiting && <div className="actions"><a className="btn main big" href={again}><Icon name="mic" />{t("fb.again")}</a><a className="btn big" href="#/">{t("fb.home")}</a></div>}
    </Page>
  );
}

const Chips = ({ label, list, lit = false }: { label: string; list: string[]; lit?: boolean }) =>
  list.length ? <div className="chips"><small>{label}</small><ul>{list.map((w) => <li key={w} className={lit ? "lit" : ""} lang="nl">{w}</li>)}</ul></div> : null;

function Fix({ m, s }: { m: Mistake; s: Session }) {
  const { notify } = useApp();
  const [saved, setSaved] = useState(Boolean(m.cardId));
  const [good, setGood] = useState(false);
  const spoken = useSpoken(m.better, m.said, useCallback((h: Heard) => { if (h.ok) setGood(true); }, []));
  const turn = s.turns.find((x) => x.id === m.turnId);
  const canReplay = s.hasRecording && turn?.from !== undefined && turn.to !== undefined;
  return (
    <article className={`fix ${good ? "good" : ""}`}>
      <p className="tag">{mistakeKind(m.kind)}</p>
      <p className="said-before" lang="nl">{canReplay && <button className="round" aria-label={`${t("listen")}: ${m.said}`} title={t("fb.yours")} onClick={() => replay(s.id, turn!.from!, turn!.to!).catch((e) => notify(explain(e)))}><Icon name="play" /></button>}<s>{m.said}</s></p>
      <p className="back" lang="nl"><SayButton text={m.better} label={t("fb.model")} quiet />{m.better}</p>
      <p className="hint">{m.why}</p>
      <div className="actions">
        {good ? <p className="right" role="status"><Icon name="check" />{t("fb.good")}</p> : <SpeakButton phase={spoken.phase} level={spoken.level} onClick={spoken.start} label={t("fb.redo")} />}
        {saved ? <small className="hint">{t("fb.saved")}</small> : <button className="btn small" onClick={async () => {
          try {
            await api.addCard({ kind: "mistake", front: m.said, back: m.better, note: m.why, resourceId: s.resourceId });
            setSaved(true);
          } catch (e) {
            notify(explain(e));
          }
        }}>{t("fb.save")}</button>}
      </div>
      <div aria-live="polite">
        {spoken.problem && <p className="hint">{spoken.problem}</p>}
        {spoken.heard?.text && !spoken.heard.ok && <p className="hint">{t("fb.try")} {t("drill.heard", { t: spoken.heard.text })}</p>}
      </div>
    </article>
  );
}

function Transcript({ s }: { s: Session }) {
  const { notify } = useApp();
  return (
    <ol className="transcript" lang="nl">
      {s.turns.map((turn) => (
        <li key={turn.id} className={turn.who}>
          <small>{t(turn.who === "you" ? "talk.you" : "talk.nathalie")}</small>
          <p>{turn.text}</p>
          {s.hasRecording && turn.who === "you" && turn.from !== undefined && turn.to !== undefined && (
            <button className="round" aria-label={`${t("listen")}: ${turn.text.slice(0, 40)}`} onClick={() => replay(s.id, turn.from!, turn.to!).catch((e) => notify(explain(e)))}><Icon name="play" /></button>
          )}
        </li>
      ))}
    </ol>
  );
}
