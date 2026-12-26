/** The card that opens on a tapped word or a highlighted passage. */
import { useEffect, useState } from "react";
import { MAX_SAVED, type Card, type Examples, type Lookup, type Pair, type Translation, type WordKind } from "../../shared/types.ts";
import { api } from "./api.ts";
import { explain, t } from "./i18n.ts";
import { Icon, Loading, SayButton, useApp } from "./ui.tsx";
import { Term, VerbForms } from "./Words.tsx";

export interface Asked {
  query: string;
  /** The sentence or paragraph around it. */
  context: string;
  x: number;
  top: number;
  bottom: number;
  /** Already saved: the word itself, or the sentence it stands in. */
  card?: Card;
  inside?: Card;
}

const wordsIn = (s: string) => s.split(/\s+/).filter(Boolean).length;

function useAnswer<T>(ask: () => Promise<T>): { found: T | null; error: unknown } {
  const [found, setFound] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    let alive = true;
    ask().then((f) => alive && setFound(f), (e) => alive && setError(e));
    return () => void (alive = false);
  }, []);
  return { found, error };
}

const Pairs = ({ list }: { list: Pair[] }) => (
  <ul className="pairs">
    {list.map((p) => (
      <li key={p.dutch}>
        <SayButton text={p.dutch} quiet />
        <p className="example"><span lang="nl">{p.dutch}</span><small>{p.translation}</small></p>
      </li>
    ))}
  </ul>
);

/** The word in other sentences. Loads by itself, because it takes longer than the meaning. */
export function ExampleList({ term, translation }: { term: string; translation: string }) {
  const { found, error } = useAnswer<Examples>(() => api.examples(term, translation));
  if (error) return <p className="hint">{explain(error)}</p>;
  if (!found) return <Loading text={t("look.examplesWait")} />;
  if (!found.examples.length && !found.combinations.length) return <p className="hint">{t("look.noExamples")}</p>;
  return (
    <div className="examples">
      {found.examples.length > 0 && <><h3>{t("look.examples")}</h3><Pairs list={found.examples} /></>}
      {found.combinations.length > 0 && <><h3>{t("look.together")}</h3><Pairs list={found.combinations} /></>}
    </div>
  );
}

interface Here { resourceId: number; /** The lesson shows the new word at once. */ onSaved(): void }

function AddButton({ front, back, resourceId, onSaved, small, ...rest }: Here & { front: string; back: string; small?: boolean; example?: string; exampleTranslation?: string; note?: string; wordKind?: WordKind; article?: "de" | "het" | ""; quote?: string; sentence?: string }) {
  const [state, setState] = useState<"" | "busy" | "done">("");
  const [error, setError] = useState<unknown>(null);
  const label = t(state === "done" ? "look.added" : "look.add");
  return (
    <>
      <button className={small ? "round" : "btn small"} disabled={state !== ""} aria-label={small ? `${label}: ${back}` : undefined} title={small ? label : undefined} onClick={async () => {
        setState("busy");
        try {
          await api.addCard({ kind: "word", front, back, resourceId, ...rest });
          setState("done");
          onSaved();
        } catch (e) {
          setError(e);
          setState("");
        }
      }}>{state === "done" ? <Icon name="check" /> : small ? <Icon name="plus" /> : null}{!small && label}</button>
      {error ? <p className="hint">{explain(error)}</p> : null}
    </>
  );
}

function Word({ asked, ...here }: Here & { asked: Asked }) {
  const { found, error } = useAnswer<Lookup>(() => api.lookup(asked.query, asked.context, "from-dutch"));
  return (
    <>
      <p className="back">{found ? <Term back={found.term} grammar={found.grammar} /> : <span lang="nl">{asked.query}</span>} <SayButton text={found?.term ?? asked.query} quiet /></p>
      {error ? <p className="hint">{explain(error)}</p> : !found ? <Loading text={t("look.wait")} /> : (
        <>
          <p>{found.translation}</p>
          <VerbForms verb={found.grammar.verb} />
          {found.note && <p className="hint">{found.note}</p>}
          <AddButton {...here} front={found.translation} back={found.term} example={found.example} exampleTranslation={found.example_translation} note={found.note}
            wordKind={found.kind} article={found.grammar.article ?? ""} quote={asked.query} sentence={asked.context} />
          <ExampleList term={found.term} translation={found.translation} />
        </>
      )}
    </>
  );
}

function Passage({ asked, ...here }: Here & { asked: Asked }) {
  const { found, error } = useAnswer<Translation>(() => api.translate(asked.query, asked.context));
  const short = wordsIn(asked.query) <= 5;
  return (
    <>
      <p className={short ? "back" : "passage"} lang="nl">{asked.query} <SayButton text={asked.query} quiet /></p>
      {error ? <p className="hint">{explain(error)}</p> : !found ? <Loading text={t("look.translating")} /> : (
        <>
          <p>{found.translation}</p>
          {asked.query.length <= MAX_SAVED && <AddButton {...here} front={found.translation} back={asked.query} quote={asked.query} sentence={asked.context} wordKind={short ? "expression" : "sentence"} />}
          {found.expressions.length > 0 && (
            <div className="examples">
              <h3>{t("look.keep")}</h3>
              <ul className="pairs">{found.expressions.map((e) => <Expression key={e.dutch} e={e} sentence={asked.query} {...here} />)}</ul>
            </div>
          )}
        </>
      )}
    </>
  );
}

function Expression({ e, sentence, ...here }: Here & { e: Pair; sentence: string }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="expression">
      <SayButton text={e.dutch} quiet />
      <p className="example"><span lang="nl">{e.dutch}</span><small>{e.translation}</small></p>
      <AddButton {...here} small front={e.translation} back={e.dutch} sentence={sentence} />
      <button className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{t(open ? "look.less" : "look.more")}</button>
      {open && <ExampleList term={e.dutch} translation={e.translation} />}
    </li>
  );
}

/** A word that is saved already: nothing to look up, nothing to save again. */
function Saved({ card, resourceId, onSaved, onClose }: Here & { card: Card; onClose(): void }) {
  const { notify } = useApp();
  const [more, setMore] = useState(false);
  const word = card.wordKind !== "sentence";
  return (
    <>
      <p className={word ? "back" : "passage"}><Term back={card.back} grammar={card.grammar} /> <SayButton text={card.back} quiet /></p>
      <p>{card.front || t("look.translating")}</p>
      <VerbForms verb={card.grammar.verb} />
      {card.note && <p className="hint">{card.note}</p>}
      <p className="kept"><Icon name="check" />{t("look.saved")}
        <button className="link" onClick={() => api.forget(card.id, resourceId).then(() => { onSaved(); onClose(); }, (e) => notify(explain(e)))}>{t("look.unsave")}</button></p>
      {word && (more ? <ExampleList term={card.back} translation={card.front} /> : <button className="link" onClick={() => setMore(true)}>{t("look.more")}</button>)}
    </>
  );
}

export function Meaning({ asked, resourceId, onSaved, onClose }: Here & { asked: Asked; onClose(): void }) {
  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);
  const width = 360;
  const left = Math.min(Math.max(12, asked.x - width / 2), Math.max(12, innerWidth - width - 12));
  // Opens on the side with more room and never runs off the screen.
  const below = innerHeight - asked.bottom >= asked.top;
  const place = below ? { top: asked.bottom + 10, maxHeight: innerHeight - asked.bottom - 22 } : { bottom: innerHeight - asked.top + 10, maxHeight: asked.top - 22 };
  return (
    <aside className="meaning" role="dialog" aria-label={asked.query} style={{ left, ...place }}>
      <button className="round" onClick={onClose} aria-label={t("close")}><Icon name="close" /></button>
      {asked.card ? <Saved card={asked.card} resourceId={resourceId} onSaved={onSaved} onClose={onClose} />
        : wordsIn(asked.query) > 1 ? <Passage asked={asked} resourceId={resourceId} onSaved={onSaved} /> : <Word asked={asked} resourceId={resourceId} onSaved={onSaved} />}
      {asked.inside && <p className="inside"><small>{t("look.inside")}</small>{asked.inside.front}</p>}
    </aside>
  );
}
