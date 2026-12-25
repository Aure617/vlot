import { useState } from "react";
import type { Level, NativeLang, UiLang } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { explain, lang, setLang, t } from "../i18n.ts";
import { useApp } from "../ui.tsx";

export function Welcome() {
  const { status, setStatus } = useApp();
  const [ui, setUi] = useState<UiLang>(lang());
  const [native, setNative] = useState<NativeLang>(status.settings.native);
  const [level, setLevel] = useState<Level>(status.settings.level);
  const [name, setName] = useState(status.settings.name);
  const [error, setError] = useState("");
  return (
    <main className="page narrow welcome">
      <img src="/icon.svg" alt="" width="56" height="56" />
      <h1>{t("hi.title")}</h1>
      <p className="lead">{t("hi.sub")}</p>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            setStatus(await api.saveSettings({ onboarded: true, ui, native, level, name }));
          } catch (x) {
            setError(explain(x));
          }
        }}
      >
        <label className="field"><span>{t("set.ui")}</span>
          <select value={ui} onChange={(e) => { const l = e.target.value as UiLang; setLang(l); setUi(l); if (l !== "nl") setNative(l); }}>
            <option value="fr">Français</option><option value="en">English</option><option value="nl">Nederlands</option>
          </select>
        </label>
        <label className="field"><span>{t("set.name")}</span><input value={name} maxLength={40} autoComplete="given-name" onChange={(e) => setName(e.target.value)} /></label>
        <LevelField value={level} onChange={setLevel} />
        {ui === "nl" && <NativeField value={native} onChange={setNative} />}
        {error && <p className="problem" role="alert">{error}</p>}
        <button className="btn main big">{t("hi.go")}</button>
        <p className="hint">{t("hi.mic")}</p>
      </form>
    </main>
  );
}

const LEVELS: Record<UiLang, Record<Level, string>> = {
  fr: { A2: "Je me débrouille avec des phrases simples", B1: "Je tiens une conversation, en cherchant mes mots", B2: "Je parle assez facilement, avec des fautes", C1: "Je parle aisément, je veux affiner" },
  en: { A2: "I manage simple sentences", B1: "I can hold a conversation, searching for words", B2: "I speak fairly easily, with mistakes", C1: "I speak with ease and want to refine it" },
  nl: { A2: "Ik red me met eenvoudige zinnen", B1: "Ik voer een gesprek, maar zoek mijn woorden", B2: "Ik spreek vrij vlot, met fouten", C1: "Ik spreek vlot en wil verfijnen" },
};

export const LevelField = ({ value, onChange }: { value: Level; onChange(l: Level): void }) => (
  <fieldset className="choices">
    <legend>{t("set.level")}</legend>
    {(["A2", "B1", "B2", "C1"] as const).map((l) => (
      <label key={l}><input type="radio" name="level" checked={value === l} onChange={() => onChange(l)} /><span><strong>{l}</strong> {LEVELS[lang()][l]}</span></label>
    ))}
  </fieldset>
);

export const NativeField = ({ value, onChange }: { value: NativeLang; onChange(l: NativeLang): void }) => (
  <label className="field"><span>{t("set.native")}</span>
    <select value={value} onChange={(e) => onChange(e.target.value as NativeLang)}><option value="fr">Français</option><option value="en">English</option></select>
  </label>
);

export function Login({ onDone }: { onDone(): void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  return (
    <main className="page narrow center">
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        try {
          await api.login(password);
          onDone();
        } catch (x) {
          setError(explain(x));
        }
      }}>
        <img src="/icon.svg" alt="" width="48" height="48" />
        <label className="field"><span>{t("login.title")}</span><input type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {error && <p className="problem" role="alert">{error}</p>}
        <button className="btn main">{t("login.go")}</button>
      </form>
    </main>
  );
}
