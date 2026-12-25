import { useState } from "react";
import type { Progress } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { t } from "../i18n.ts";
import { Loading, mistakeKind, money, Page, Problem, SessionRow, shortDate, useLoad } from "../ui.tsx";

export function ProgressScreen() {
  const { data: p, error, reload } = useLoad(api.progress, []);
  const sessions = useLoad(api.sessions, []);
  if (error) return <Page title={t("progress")}><Problem error={error} onRetry={reload} /></Page>;
  if (!p) return <Page title={t("progress")}><Loading /></Page>;
  if (!p.totals.sessions) return <Page title={t("progress")}><p className="lead">{t("pr.empty")}</p></Page>;
  const x = p.totals;
  return (
    <Page title={t("progress")}>
      <dl className="totals">
        {([[x.yourMinutes < 10 ? x.yourMinutes.toFixed(1) : Math.round(x.yourMinutes), "pr.spoken"], [p.streak, "pr.streak"], [x.sessions, "pr.sessions"], [x.wordsKnown, "pr.known"], [x.mistakesFixed, "pr.fixed"]] as const).map(([n, k]) => <div key={k}><dt>{t(k)}</dt><dd>{n}</dd></div>)}
      </dl>
      <Days days={p.days} />
      {p.pace.length > 1 && <Pace pace={p.pace} />}
      {p.topMistakes.length > 0 && (
        <section><h2>{t("pr.often")}</h2>
          <ul className="often">{p.topMistakes.map((m) => <li key={m.kind}><span>{mistakeKind(m.kind)}</span><i style={{ width: `${(m.count / p.topMistakes[0]!.count) * 100}%` }} /><b>{m.count}</b></li>)}</ul>
        </section>
      )}
      <section><h2>{t("pr.history")}</h2><ul className="rows">{sessions.data?.map((s) => <SessionRow key={s.id} s={s} />)}</ul></section>
      {x.cost > 0 && <p className="hint">{t("pr.cost", { c: money(x.cost) })}</p>}
    </Page>
  );
}

/** Minutes spoken per day, last twelve weeks. */
function Days({ days }: { days: Progress["days"] }) {
  const [on, setOn] = useState<number | null>(null);
  const minutes = days.map((d) => d.yourSeconds / 60);
  const top = Math.max(5, Math.ceil(Math.max(...minutes) / 5) * 5);
  const d = on === null ? null : days[on]!;
  return (
    <section>
      <h2>{t("pr.days")}</h2>
      <p className="hint readout" aria-live="off">{d ? <><strong>{(d.yourSeconds / 60).toFixed(1)} {t("minutesShort")}</strong> {shortDate(d.date)}</> : t("pr.daysSub")}</p>
      <div className="chart" onPointerLeave={() => setOn(null)}>
        <span className="axis" aria-hidden="true">{top}</span>
        <div className="bars" role="img" aria-label={`${t("pr.daysSub")}: ${days.filter((x) => x.yourSeconds > 0).map((x) => `${shortDate(x.date)} ${(x.yourSeconds / 60).toFixed(1)}`).join(", ")}`}>
          {days.map((x, i) => <span key={x.date} className={on === i ? "on" : ""} onPointerEnter={() => setOn(i)} onPointerDown={() => setOn(i)}><i style={{ height: `${(minutes[i]! / top) * 100}%` }} /></span>)}
        </div>
      </div>
      <p className="ends" aria-hidden="true"><span>{shortDate(days[0]!.date)}</span><span>{shortDate(days.at(-1)!.date)}</span></p>
    </section>
  );
}

function Pace({ pace }: { pace: Progress["pace"] }) {
  const [on, setOn] = useState<number | null>(null);
  const w = 600;
  const h = 150;
  const values = pace.map((p) => p.wordsPerMinute);
  const low = Math.max(0, Math.floor((Math.min(...values) - 10) / 20) * 20);
  const high = Math.max(low + 40, Math.ceil((Math.max(...values) + 10) / 20) * 20);
  const x = (i: number) => 8 + (i / (pace.length - 1)) * (w - 16);
  const y = (v: number) => h - 8 - ((v - low) / (high - low)) * (h - 16);
  const shown = on ?? pace.length - 1;
  return (
    <section>
      <h2>{t("pr.pace")}</h2>
      <p className="hint readout"><strong>{values[shown]}</strong> {shortDate(pace[shown]!.date)} · {t("pr.paceSub")}</p>
      <svg className="line" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`${t("pr.pace")}: ${pace.map((p) => `${shortDate(p.date)} ${p.wordsPerMinute}`).join(", ")}`}
        onPointerLeave={() => setOn(null)} onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setOn(Math.max(0, Math.min(pace.length - 1, Math.round((((e.clientX - box.left) / box.width) * w - 8) / ((w - 16) / (pace.length - 1))))));
        }}>
        <path className="grid" d={`M0 ${h - 8}H${w}`} />
        <path className="hair" d={`M${x(shown)} 0V${h}`} opacity={on === null ? 0 : 1} />
        <path className="trace" d={values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join("")} />
        <circle cx={x(shown)} cy={y(values[shown]!)} r="6" />
      </svg>
    </section>
  );
}
