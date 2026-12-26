import { useCallback, useEffect, useRef, useState } from "react";
import type { Card, Grade } from "../../../shared/types.ts";
import { api, say, stopPlaying, type Heard } from "../api.ts";
import { recordAnswer } from "../audio.ts";
import { explain, t } from "../i18n.ts";
import { Icon, SayButton, useApp } from "../ui.tsx";
import { Term, VerbForms } from "../Words.tsx";

export type SpokenState = { phase: "idle" | "opening" | "listening" | "checking"; level: number; heard: Heard | null; problem: string };

/** Records one sentence and checks it against what was expected. `mistake` is what he said the first time, if anything. */
export function useSpoken(expected: string, mistake: string, onResult: (h: Heard) => void) {
  const [state, setState] = useState<SpokenState>({ phase: "idle", level: 0, heard: null, problem: "" });
  const recording = useRef<ReturnType<typeof recordAnswer> | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      recording.current?.cancel();
    };
  }, []);
  const start = useCallback(async () => {
    if (recording.current) return recording.current.stop();
    stopPlaying();
    setState({ phase: "opening", level: 0, heard: null, problem: "" });
    try {
      recording.current = recordAnswer((level) => alive.current && setState((s) => (s.phase === "opening" || s.phase === "listening" ? { ...s, phase: "listening", level } : s)));
      const pcm = await recording.current.done;
      recording.current = null;
      if (!alive.current) return;
      setState((s) => ({ ...s, phase: "checking", level: 0 }));
      const heard = pcm.length < 3200 ? { text: "", score: 0, ok: false, words: [] } : await api.listen(pcm, expected, mistake);
      if (!alive.current) return;
      setState({ phase: "idle", level: 0, heard, problem: heard.text ? "" : t("drill.nothing") });
      if (heard.text) onResult(heard);
    } catch (e) {
      recording.current = null;
      if (alive.current) setState({ phase: "idle", level: 0, heard: null, problem: explain(e) });
    }
  }, [expected, mistake, onResult]);
  return { ...state, start };
}

export const SpeakButton = ({ phase, level, onClick, label }: { phase: SpokenState["phase"]; level: number; onClick(): void; label: string }) => (
  <button className={`btn main speak ${phase}`} style={{ "--level": Math.min(1, level * 9) } as React.CSSProperties} disabled={phase === "checking"} onClick={onClick}>
    <Icon name={phase === "listening" ? "stop" : "mic"} />{phase === "listening" ? t("drill.listening") : phase === "opening" ? t("drill.opening") : phase === "checking" ? t("drill.checking") : label}
  </button>
);

export const HeardWords = ({ words }: { words: Heard["words"] }) => (
  <span lang="nl">{words.map((w, i) => <span key={i} className={w.ok ? "" : "missed"}>{w.word}{i < words.length - 1 ? " " : ""}</span>)}</span>
);

/** Speaks through a pile of cards. A card said wrong comes back once before the end. */
export function Drill({ cards, practice = false, onDone, onProgress }: { cards: Card[]; /** Drawn at random, so most of them were not due yet. */ practice?: boolean; onDone(): void; onProgress?: () => void }) {
  const [queue, setQueue] = useState(cards);
  const [at, setAt] = useState(0);
  const [first, setFirst] = useState(0);
  const total = cards.length;
  const card = queue[at];
  if (!card) {
    return (
      <div className="drill end">
        <h2>{t("drill.end")}</h2>
        <p className="lead">{t("drill.score", { a: first, b: total })}</p>
        <button className="btn main big" onClick={onDone}>{t("done")}</button>
      </div>
    );
  }
  return (
    <div className="drill">
      <progress max={queue.length} value={at} aria-label={`${at} / ${queue.length}`} />
      <One key={`${card.id}-${at}`} card={card} repeat={at >= total} practice={practice} onNext={(ok) => {
        if (at < total) {
          if (ok) setFirst((n) => n + 1);
          else setQueue((q) => [...q, card]);
        }
        setAt((n) => n + 1);
        onProgress?.();
      }} />
    </div>
  );
}

function One({ card, repeat, practice, onNext }: { card: Card; repeat: boolean; practice: boolean; onNext(ok: boolean): void }) {
  const { notify, status } = useApp();
  const [tries, setTries] = useState(0);
  const [shown, setShown] = useState(false);
  const [right, setRight] = useState(false);
  /** The answer was shown before he found it, so it counts as not known. */
  const [helped, setHelped] = useState(false);
  const onResult = useCallback((h: Heard) => {
    setTries((n) => n + 1);
    if (h.ok) setRight(true);
    if (h.ok || tries >= 1) {
      setShown(true);
      if (!h.ok) {
        setHelped(true);
        void say(card.back).catch(() => {});
      }
    }
  }, [card.back, tries]);
  const spoken = useSpoken(card.back, card.kind === "mistake" ? card.front : "", onResult);
  const canListen = status.localSpeech || status.keys.gemini || status.keys.openai;

  const finish = async (grade: Grade) => {
    // A repeat at the end of the pile is practice only: the first answer already set the date.
    // Knowing a word again long before its date proves little, so a quiz only moves dates of words that were due or that he missed.
    const early = practice && !(card.due && Date.parse(card.due) <= Date.now());
    if (!repeat && !(early && grade !== "again")) await api.review(card.id, grade).catch((e) => notify(explain(e)));
    onNext(grade !== "again");
  };
  const reveal = () => {
    setShown(true);
    setHelped(true);
    void say(card.back).catch(() => {});
  };
  const grade: Grade = right && !helped ? (tries <= 1 ? "good" : "hard") : "again";

  return (
    <article className={`card ${card.kind}`}>
      <p className="ask">{t(card.kind === "word" ? "drill.word" : "drill.mistake")}</p>
      <p className="front" lang={card.kind === "mistake" ? "nl" : undefined}>{card.kind === "mistake" ? <s>{card.front}</s> : card.front}</p>
      {!shown && card.kind === "mistake" && card.note && <p className="hint">{card.note}</p>}
      <div className="result" aria-live="polite">
        {spoken.problem && <p className="hint">{spoken.problem}</p>}
        {spoken.heard?.text && !right && <p className="hint">{t("drill.wrong")} {t("drill.heard", { t: spoken.heard.text })}</p>}
        {right && <p className="right"><Icon name="check" />{t("drill.right")}</p>}
        {shown && (
          <div className="answer">
            <p className="back" lang="nl">{spoken.heard?.text && !right ? <HeardWords words={spoken.heard.words} /> : <Term back={card.back} grammar={card.grammar} />} <SayButton text={card.back} quiet /></p>
            <VerbForms verb={card.grammar.verb} />
            {card.example && <p className="example"><span lang="nl">{card.example}</span><small>{card.exampleTranslation}</small></p>}
            {card.note && <p className="hint">{card.note}</p>}
            {!right && <p>{t("drill.sayIt")}</p>}
          </div>
        )}
      </div>
      <div className="actions">
        {canListen && !right && <SpeakButton phase={spoken.phase} level={spoken.level} onClick={spoken.start} label={shown || tries ? t("drill.again") : t("drill.speak")} />}
        {!shown && <button className={canListen ? "btn" : "btn main"} onClick={reveal}>{t("drill.show")}</button>}
        {shown && canListen && <button className={right ? "btn main" : "btn"} autoFocus={right} onClick={() => finish(grade)}>{t("next")}</button>}
        {shown && canListen && !right && tries > 0 && <button className="btn" onClick={() => finish("good")}>{t("drill.wasRight")}</button>}
        {shown && !canListen && <><button className="btn" onClick={() => finish("again")}>{t("drill.didnt")}</button><button className="btn main" onClick={() => finish("good")}>{t("drill.knew")}</button></>}
      </div>
    </article>
  );
}
