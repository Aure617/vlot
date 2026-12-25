import type { Grade } from "../../shared/types.ts";

export interface Memory { interval: number; ease: number; reps: number; lapses: number }

const DAY = 86_400_000;

/**
 * Spaced repetition tuned for someone relearning: words come back sooner after a miss,
 * and grow quickly once recalled, because old knowledge returns faster than new.
 */
export function next(m: Memory, grade: Grade, at = new Date()): Memory & { due: string } {
  const due = (ms: number) => new Date(at.getTime() + ms).toISOString();
  if (grade === "again") {
    return { interval: 0, ease: Math.max(1.4, m.ease - 0.2), reps: 0, lapses: m.lapses + (m.reps > 0 ? 1 : 0), due: due(5 * 60_000) };
  }
  const ease = Math.min(3, Math.max(1.4, m.ease + (grade === "hard" ? -0.15 : grade === "easy" ? 0.15 : 0)));
  let interval: number;
  if (m.reps === 0) interval = grade === "hard" ? 1 : grade === "good" ? 1 : 4;
  else if (m.reps === 1) interval = grade === "hard" ? 2 : grade === "good" ? 4 : 8;
  else interval = m.interval * (grade === "hard" ? 1.2 : grade === "good" ? ease : ease * 1.3);
  interval = Math.min(180, Math.round(interval * 10) / 10);
  // Come back at the start of that day, not at the exact minute, so a daily habit catches everything.
  const target = new Date(at.getTime() + interval * DAY);
  target.setHours(4, 0, 0, 0);
  return { interval, ease, reps: m.reps + 1, lapses: m.lapses, due: target.toISOString() };
}
