/** A paragraph of a lesson, word by word, with the saved words and sentences marked. */
import { memo, type ReactNode } from "react";
import { split, type Mark } from "./marks.ts";

/** Marks can sit inside each other: a saved word in a saved sentence. */
function weave(words: string[], base: number, marks: Mark[], from: number, to: number): ReactNode[] {
  const out: ReactNode[] = [];
  let i = from;
  let m = 0;
  while (i <= to) {
    while (m < marks.length && marks[m]!.from < i) m++;
    const mark = marks[m];
    if (mark && mark.from === i) {
      const end = Math.min(mark.to, to);
      const inner = marks.slice(m + 1).filter((x) => x.from >= i && x.from <= end && (x.to - x.from < mark.to - mark.from));
      out.push(<mark key={`m${i}`} data-card={mark.card}>{weave(words, base, inner, i, end)}</mark>);
      i = end + 1;
    } else {
      out.push(<span key={i} data-w="">{words[i - base]}</span>);
      i++;
    }
    if (i <= to) out.push(" ");
  }
  return out;
}

export const Paragraph = memo(function Paragraph({ text, base, marks }: { text: string; base: number; marks: Mark[] }) {
  const words = split(text);
  const last = base + words.length - 1;
  // A sentence can run on from the paragraph before.
  const mine = marks.filter((m) => m.from <= last && m.to >= base).map((m) => ({ ...m, from: Math.max(m.from, base) })).sort((a, b) => a.from - b.from || b.to - a.to);
  return <p>{weave(words, base, mine, base, last)}</p>;
}, (a, b) => a.text === b.text && a.base === b.base && same(a.marks, b.marks));
const same = (a: Mark[], b: Mark[]) => a === b || (a.length === b.length && a.every((m, i) => m.card === b[i]!.card && m.from === b[i]!.from && m.to === b[i]!.to));
