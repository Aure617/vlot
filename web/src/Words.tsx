/** Saved words and sentences, wherever they are listed. Everything but the word and its meaning stays folded away. */
import { useState, type ReactNode } from "react";
import type { Card, Grammar } from "../../shared/types.ts";
import { api } from "./api.ts";
import { explain, t, type Key } from "./i18n.ts";
import { ExampleList } from "./Meaning.tsx";
import { Icon, SayButton, useApp } from "./ui.tsx";

/** "de vakbond": the article stands out, because it has to be learned with the word. "fundamenteel recht" gets it behind, since in front it would change the adjective. */
export function Term({ back, grammar }: { back: string; grammar: Grammar }) {
  const a = grammar.article;
  if (!a) return <strong lang="nl">{back}</strong>;
  const article = <b className={`art ${a}`} lang="nl" title={t(`gram.${a}`)}>{a}</b>;
  const word = back.replace(/^(de|het|een)\s+/i, "");
  return word === back && /\s/.test(word) ? <><strong lang="nl">{word}</strong> ({article})</> : <>{article} <strong lang="nl">{word}</strong></>;
}

export function VerbForms({ verb }: { verb: Grammar["verb"] }) {
  if (!verb) return null;
  if (verb.regular) return <span className="verb">{t("gram.regular")}</span>;
  return <span className="verb irregular">{t("gram.irregular")} <span lang="nl">{verb.past} · {verb.participle}</span></span>;
}

export const kindOf = (c: Card) => (c.kind === "mistake" ? "mistake" : c.wordKind === "sentence" || c.back.split(" ").length > 5 ? "sentence" : "word");

interface ListProps {
  cards: Card[];
  /** The word to point out, after hovering over it in the text. */
  lit?: number | null;
  onChange(): void;
  onRemove(c: Card): Promise<unknown>;
  /** Shown instead of the bin, for words that are only suggested. */
  onSave?: (c: Card) => Promise<unknown>;
  sources?: boolean;
  /** A short remark per word, such as when it comes back. */
  aside?: (c: Card) => string;
  title?: ReactNode;
}

export function WordList({ cards, lit, onChange, onRemove, onSave, sources, aside, title }: ListProps) {
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const all = cards.length > 0 && cards.every((c) => open.has(c.id));
  return (
    <div className="words">
      <div className="words-head">
        {title}
        {cards.length > 0 && <button className="link" aria-expanded={all} onClick={() => setOpen(all ? new Set() : new Set(cards.map((c) => c.id)))}>{t(all ? "list.fold" : "list.unfold")}</button>}
      </div>
      <ul className="wordlist">
        {cards.map((c) => (
          <Row key={c.id} c={c} open={open.has(c.id)} lit={lit === c.id} sources={sources} aside={aside} onChange={onChange} onRemove={onRemove} onSave={onSave}
            onToggle={() => setOpen((s) => { const next = new Set(s); if (!next.delete(c.id)) next.add(c.id); return next; })} />
        ))}
      </ul>
    </div>
  );
}

function Row({ c, open, lit, sources, aside, onToggle, onChange, onRemove, onSave }: Omit<ListProps, "cards" | "lit" | "title"> & { c: Card; open: boolean; lit: boolean; onToggle(): void }) {
  const { notify } = useApp();
  const [busy, setBusy] = useState(false);
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    await work().then(onChange, (e) => notify(explain(e)));
    setBusy(false);
  };
  const kind = kindOf(c);
  return (
    <li data-card={c.id} className={[lit && "lit", kind === "sentence" && "long"].filter(Boolean).join(" ")}>
      <SayButton text={c.back} quiet />
      <div className="word">
        <button className="word-main" aria-expanded={open} onClick={onToggle}>
          <span className="word-line">
            <span><Term back={c.back} grammar={c.grammar} /></span>
            <span className="means" lang={kind === "mistake" ? "nl" : undefined}>{kind === "mistake" ? <s>{c.front}</s> : c.front || (c.pending ? t("look.translating") : "")}</span>
          </span>
          <VerbForms verb={c.grammar.verb} />
          {aside?.(c) && <small>{aside(c)}</small>}
        </button>
        {!c.front && !c.pending && <button className="btn small" disabled={busy} onClick={() => act(() => api.translateCard(c.id))}>{t("look.translate")}</button>}
        {sources && c.sources.length > 0 && <From c={c} most={open ? 99 : 1} />}
        {open && <More c={c} />}
      </div>
      {onSave
        ? <button className="round" disabled={busy} aria-label={`${t("look.add")}: ${c.back}`} title={t("look.add")} onClick={() => act(() => onSave(c))}><Icon name="plus" /></button>
        : <button className="round" disabled={busy} aria-label={`${t("remove")}: ${c.back}`} title={t("remove")} onClick={() => act(() => onRemove(c))}><Icon name="trash" /></button>}
    </li>
  );
}

/** The texts a word was found in. */
const From = ({ c, most }: { c: Card; most: number }) => (
  <p className="from">
    {c.sources.slice(0, most).map((s) => <a key={s.id} href={`#/lesson/${s.id}/read`}><Icon name={kindIcon(s.kind)} /><span lang="nl">{s.title}</span></a>)}
    {c.sources.length > most && <span>{t("list.more", { n: c.sources.length - most })}</span>}
  </p>
);
export const kindIcon = (k: string) => (k === "youtube" ? "video" : k === "audio" || k === "podcast" ? "podcast" : "article");

function More({ c }: { c: Card }) {
  const [examples, setExamples] = useState(false);
  const word = kindOf(c) === "word";
  // The sentence it was saved from, unless that is the saved sentence itself.
  const sentence = c.sources.find((s) => s.sentence && s.sentence !== c.back)?.sentence;
  return (
    <div className="word-more">
      {c.grammar.article && <p className="hint">{t(`gram.${c.grammar.article}` as Key)}</p>}
      {c.example && <p className="example"><span lang="nl">{c.example}</span><small>{c.exampleTranslation}</small></p>}
      {c.note && <p className="hint">{c.note}</p>}
      {word && sentence && <p className="example"><small>{t("list.inText")}</small><span lang="nl">{sentence.length > 240 ? `${sentence.slice(0, 240)}…` : sentence}</span></p>}
      {word && c.front && (examples ? <ExampleList term={c.back} translation={c.front} /> : <button className="link" onClick={() => setExamples(true)}>{t("look.more")}</button>)}
    </div>
  );
}
