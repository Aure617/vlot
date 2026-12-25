/** The card that opens on a tapped word or a highlighted passage. */
import { useEffect, useState } from "react";
import type { Examples, Lookup, Pair, Translation } from "../../shared/types.ts";
import { api } from "./api.ts";
import { explain, t } from "./i18n.ts";
import { Icon, Loading, SayButton } from "./ui.tsx";

export interface Asked {
  query: string;
  /** The sentence or paragraph around it. */
  context: string;
  x: number;
  top: number;
  bottom: number;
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

function AddButton({ front, back, resourceId, small, ...rest }: { front: string; back: string; resourceId: number; small?: boolean; example?: string; exampleTranslation?: string; note?: string }) {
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
        } catch (e) {
          setError(e);
          setState("");
        }
      }}>{state === "done" ? <Icon name="check" /> : small ? <Icon name="plus" /> : null}{!small && label}</button>
      {error ? <p className="hint">{explain(error)}</p> : null}
    </>
  );
}

function Word({ asked, resourceId }: { asked: Asked; resourceId: number }) {
  const { found, error } = useAnswer<Lookup>(() => api.lookup(asked.query, asked.context, "from-dutch"));
  return (
    <>
      <p className="back" lang="nl">{found?.term ?? asked.query} <SayButton text={found?.term ?? asked.query} quiet /></p>
      {error ? <p className="hint">{explain(error)}</p> : !found ? <Loading text={t("look.wait")} /> : (
        <>
          <p>{found.translation}</p>
          {found.note && <p className="hint">{found.note}</p>}
          <AddButton front={found.translation} back={found.term} example={found.example} exampleTranslation={found.example_translation} note={found.note} resourceId={resourceId} />
          <ExampleList term={found.term} translation={found.translation} />
        </>
      )}
    </>
  );
}

function Passage({ asked, resourceId }: { asked: Asked; resourceId: number }) {
  const { found, error } = useAnswer<Translation>(() => api.translate(asked.query, asked.context));
  const short = wordsIn(asked.query) <= 5;
  return (
    <>
      <p className={short ? "back" : "passage"} lang="nl">{asked.query} <SayButton text={asked.query} quiet /></p>
      {error ? <p className="hint">{explain(error)}</p> : !found ? <Loading text={t("look.translating")} /> : (
        <>
          <p>{found.translation}</p>
          {wordsIn(asked.query) <= 15 && <AddButton front={found.translation} back={asked.query} resourceId={resourceId} />}
          {found.expressions.length > 0 && (
            <div className="examples">
              <h3>{t("look.keep")}</h3>
              <ul className="pairs">{found.expressions.map((e) => <Expression key={e.dutch} e={e} resourceId={resourceId} />)}</ul>
            </div>
          )}
        </>
      )}
    </>
  );
}

function Expression({ e, resourceId }: { e: Pair; resourceId: number }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="expression">
      <SayButton text={e.dutch} quiet />
      <p className="example"><span lang="nl">{e.dutch}</span><small>{e.translation}</small></p>
      <AddButton small front={e.translation} back={e.dutch} resourceId={resourceId} />
      <button className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{t(open ? "look.less" : "look.more")}</button>
      {open && <ExampleList term={e.dutch} translation={e.translation} />}
    </li>
  );
}

export function Meaning({ asked, resourceId, onClose }: { asked: Asked; resourceId: number; onClose(): void }) {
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
      {wordsIn(asked.query) > 1 ? <Passage asked={asked} resourceId={resourceId} /> : <Word asked={asked} resourceId={resourceId} />}
    </aside>
  );
}
