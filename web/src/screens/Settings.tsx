import { useEffect, useState } from "react";
import type { EngineId, Settings, TextProviderId, UiLang } from "../../../shared/types.ts";
import { api, type GoogleVoice } from "../api.ts";
import { explain, lang, t, type Key } from "../i18n.ts";
import { Icon, Page, useApp } from "../ui.tsx";
import { LevelField, NativeField } from "./Welcome.tsx";

const PROVIDER: Record<TextProviderId, string> = { openrouter: "OpenRouter", anthropic: "Anthropic", gemini: "Google", openai: "OpenAI", ollama: "Ollama" };

export function SettingsScreen() {
  const { status, setStatus, notify } = useApp();
  const s = status.settings;
  const [voices, setVoices] = useState<GoogleVoice[]>([]);
  useEffect(() => {
    if (status.keys.gemini) api.voices().then(setVoices, () => {});
  }, [status.keys.gemini]);
  const best = status.engines.find((e) => e.ready);
  const save = async (patch: Partial<Settings>) => {
    try {
      setStatus(await api.saveSettings(patch));
    } catch (e) {
      notify(explain(e));
    }
  };
  return (
    <Page title={t("settings")}>
      <section className="stack">
        <h2>{t("set.talk")}</h2>
        <fieldset className="choices engines">
          <legend>{t("set.engine")}</legend>
          <label><input type="radio" name="engine" checked={s.engine === "auto"} onChange={() => save({ engine: "auto" })} />
            <span><strong>{t("set.engine.auto")}</strong> {best ? t(`eng.${best.id}`) : t("e.no-engine")}</span></label>
          {status.engines.map((e) => (
            <label key={e.id} className={e.ready ? "" : "off"}>
              <input type="radio" name="engine" disabled={!e.ready} checked={s.engine === e.id} onChange={() => save({ engine: e.id as EngineId })} />
              <span><strong>{t(`eng.${e.id}`)}</strong> <b className="price">{e.free ? t("talk.free") : t("eng.perMin", { c: e.pricePerMinute.toFixed(3).replace(/0$/, "") })}</b><br />
                {t(`eng.${e.id}.sub`)}{!e.ready && e.missing && <em> ({t(`eng.need.${e.missing}` as Key)})</em>}</span>
            </label>
          ))}
        </fieldset>
        <label className="field"><span>{t("set.turn")}</span>
          <select value={s.turnStyle} onChange={(e) => save({ turnStyle: e.target.value as Settings["turnStyle"] })}><option value="tap">{t("set.turn.tap")}</option><option value="auto">{t("set.turn.auto")}</option></select>
        </label>
        {s.turnStyle === "auto" && <Slide label={t("set.patience")} value={s.patience} min={0.6} max={5} step={0.2} show={(v) => t("set.seconds", { n: v.toFixed(1) })} onSave={(patience) => save({ patience })} />}
        <Slide label={t("set.minutes")} value={s.minutes} min={3} max={30} step={1} show={(v) => `${v} ${t("minutesShort")}`} onSave={(minutes) => save({ minutes })} />
        <Check label={t("set.slow")} on={s.slowSpeech} onChange={(slowSpeech) => save({ slowSpeech })} />
        <Check label={t("set.captions")} on={s.captions} onChange={(captions) => save({ captions })} />
        {voices.length > 0 && (
          <label className="field"><span>{t("set.voice")}</span>
            <select value={s.geminiVoice} onChange={(e) => save({ geminiVoice: e.target.value })}>
              <option value="">{t("set.voice.default")}</option>
              {voices.map((v) => <option key={v.id} value={v.id}>{v.name} ({[v.language, v.gender].filter(Boolean).join(", ")})</option>)}
            </select>
          </label>
        )}
      </section>

      <section className="stack">
        <h2>{t("set.local")}</h2>
        <LocalSetup />
      </section>

      <section className="stack">
        <h2>{t("set.you")}</h2>
        <Text label={t("set.name")} value={s.name} onSave={(name) => save({ name })} />
        <label className="field"><span>{t("set.ui")}</span>
          <select value={s.ui} onChange={(e) => save({ ui: e.target.value as UiLang })}><option value="fr">Français</option><option value="en">English</option><option value="nl">Nederlands</option></select>
        </label>
        <NativeField value={s.native} onChange={(native) => save({ native })} />
        <LevelField value={s.level} onChange={(level) => save({ level })} />
      </section>

      <section className="stack">
        <h2>{t("set.keys")}</h2>
        <p className="hint">{t("set.keysSub")}</p>
        {(["gemini", "openrouter", "anthropic", "openai"] as const).map((k) => <KeyField key={k} name={k} set={status.keys[k]} />)}
      </section>

      <section className="stack">
        <h2>{t("set.text")}</h2>
        <p className="hint">{status.text ? t("set.text.now", { m: status.text.label }) : t("set.text.none")}</p>
        <label className="field"><span>{t("set.text")}</span>
          <select value={s.textProvider} onChange={(e) => save({ textProvider: e.target.value as Settings["textProvider"], textModel: "" })}>
            <option value="auto">{t("set.text.auto")}</option>
            {(Object.keys(PROVIDER) as TextProviderId[]).map((p) => <option key={p} value={p}>{PROVIDER[p]}</option>)}
          </select>
        </label>
        {s.textProvider !== "auto" && <Text key={s.textProvider} label={t("set.model")} value={s.textModel} onSave={(textModel) => save({ textModel })} />}
      </section>

      <section className="stack">
        <h2>{t("news.title")}</h2>
        <Feeds value={s.feeds} onSave={(feeds) => save({ feeds })} />
      </section>
    </Page>
  );
}

const units = (size: string) => { const s = size.replace("about ", "± "); return lang() === "fr" ? s.replace("GB", "Go").replace("MB", "Mo") : s; };

/** Everything the free version needs, installed from here. */
function LocalSetup() {
  const { status, setStatus, refresh, notify } = useApp();
  const { setup, localModel: model } = status;
  const busy = setup && !setup.error && setup.percent < 100;
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => void refresh(), 1500);
    return () => clearInterval(timer);
  }, [Boolean(busy), refresh]);
  const start = async (what: "speech" | "model") => {
    try {
      setStatus(await api.setup(what));
    } catch (e) {
      notify(explain(e));
    }
  };
  const row = (what: "speech" | "model", label: string, ready: boolean, size: string, blocked = false) => (
    <li>
      <span><strong>{label}</strong><small>{ready ? t("set.local.yes") : size}</small></span>
      {ready ? <Icon name="check" /> : busy && setup.what === what ? <progress max={100} value={setup.percent} aria-label={label} />
        : !blocked && <button className="btn small" disabled={Boolean(busy)} onClick={() => start(what)}>{t("set.local.install")}</button>}
    </li>
  );
  return (
    <>
      <p className="hint">{t("set.local.sub")}</p>
      <ul className="setup">
        {row("speech", t("set.local.speech"), status.localSpeech, units("about 1.1 GB"))}
        {row("model", `${t("set.local.model")} ${model.name}`, model.installed, units(model.size), !status.ollamaRunning)}
      </ul>
      {!status.ollamaRunning && <p className="notice"><span>{t("set.local.noOllama")} <a href="https://ollama.com/download" target="_blank" rel="noreferrer">ollama.com/download</a></span><button className="btn small" onClick={refresh}>{t("retry")}</button></p>}
      {setup?.error && <p className="problem" role="alert">{setup.error}</p>}
    </>
  );
}

function KeyField({ name, set }: { name: "gemini" | "openai" | "openrouter" | "anthropic"; set: boolean }) {
  const { setStatus, notify } = useApp();
  const [value, setValue] = useState("");
  const save = async (v: string) => {
    try {
      setStatus(await api.saveKeys({ [name]: v.trim() }));
      setValue("");
      if (v) notify(t("set.saved"));
    } catch (e) {
      notify(explain(e));
    }
  };
  return (
    <form className="field key" onSubmit={(e) => { e.preventDefault(); if (value.trim()) void save(value); }}>
      <label htmlFor={`key-${name}`}>{t(`set.key.${name}`)}</label>
      {set ? <p><Icon name="check" />{t("set.keySet")} <button type="button" className="btn small" onClick={() => save("")}>{t("remove")}</button></p>
        : <div className="add-line"><input id={`key-${name}`} type="password" autoComplete="off" spellCheck={false} value={value} placeholder={t("set.keyPlaceholder")} onChange={(e) => setValue(e.target.value)} /><button className="btn" disabled={!value.trim()}>{t("save")}</button></div>}
    </form>
  );
}

const Check = ({ label, on, onChange }: { label: string; on: boolean; onChange(on: boolean): void }) => (
  <label className="check"><input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} /><span>{label}</span></label>
);

function Slide({ label, value, min, max, step, show, onSave }: { label: string; value: number; min: number; max: number; step: number; show(v: number): string; onSave(v: number): void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const done = () => v !== value && onSave(v);
  return <label className="field slide"><span>{label} <output>{show(v)}</output></span><input type="range" min={min} max={max} step={step} value={v} onChange={(e) => setV(Number(e.target.value))} onPointerUp={done} onKeyUp={done} onBlur={done} /></label>;
}

function Text({ label, value, onSave }: { label: string; value: string; onSave(v: string): void }) {
  const [v, setV] = useState(value);
  return <label className="field"><span>{label}</span><input value={v} maxLength={120} onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onSave(v)} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} /></label>;
}

function Feeds({ value, onSave }: { value: string[]; onSave(v: string[]): void }) {
  const [v, setV] = useState(value.join("\n"));
  return <label className="field"><span>{t("set.feeds")}</span><textarea rows={4} spellCheck={false} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => { const list = v.split(/\s+/).filter(Boolean); if (list.join() !== value.join()) onSave(list); }} /></label>;
}
