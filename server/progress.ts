import { dayOf, progressRows } from "./db.ts";
import type { Progress } from "../shared/types.ts";

const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return dayOf(d);
};

export function progress(): Progress {
  const { sessions, reviews, cards, cost } = progressRows();
  const days = new Map<string, Progress["days"][number]>();
  const day = (key: string) => {
    let d = days.get(key);
    if (!d) days.set(key, (d = { date: key, yourSeconds: 0, sessions: 0, reviews: 0 }));
    return d;
  };
  for (const s of sessions) {
    const d = day(dayOf(s.started_at));
    d.yourSeconds += s.your_seconds;
    d.sessions++;
  }
  for (const r of reviews) day(dayOf(r.at)).reviews++;

  // A day counts once he spoke or reviewed. Today not being done yet does not break the streak.
  let streak = 0;
  for (let i = days.has(daysAgo(0)) ? 0 : 1; days.has(daysAgo(i)); i++) streak++;

  const kinds = new Map<string, number>();
  for (const s of sessions.slice(-20)) for (const m of (s.feedback ? JSON.parse(s.feedback).mistakes : []) as { kind: string }[]) kinds.set(m.kind, (kinds.get(m.kind) ?? 0) + 1);

  const count = (kind: string, known: boolean) => cards.filter((c) => c.kind === kind && c.interval >= 21 === known).length;
  return {
    days: Array.from({ length: 84 }, (_, i) => daysAgo(83 - i)).map((key) => days.get(key) ?? { date: key, yourSeconds: 0, sessions: 0, reviews: 0 }),
    totals: {
      sessions: sessions.length, yourMinutes: sessions.reduce((n, s) => n + s.your_seconds, 0) / 60,
      wordsKnown: count("word", true), wordsLearning: count("word", false), mistakesFixed: count("mistake", true), mistakesOpen: count("mistake", false), cost,
    },
    streak,
    pace: sessions.filter((s) => s.your_seconds >= 20).slice(-30).map((s) => ({
      date: s.started_at, wordsPerMinute: Math.round(s.your_words / (s.your_seconds / 60)), share: s.your_seconds / Math.max(1, s.your_seconds + s.partner_seconds),
    })),
    topMistakes: [...kinds].map(([kind, n]) => ({ kind, count: n })).sort((a, b) => b.count - a.count).slice(0, 5),
  };
}
