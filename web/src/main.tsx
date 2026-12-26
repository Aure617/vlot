import "@fontsource-variable/schibsted-grotesk/index.css";
import "@fontsource-variable/literata/index.css";
import "./styles.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Mode, Status } from "../../shared/types.ts";
import { api } from "./api.ts";
import { explain, setLang, t, type Key } from "./i18n.ts";
import { AppContext, Icon, Loading, Problem } from "./ui.tsx";
import { Home } from "./screens/Home.tsx";
import { Lesson } from "./screens/Lesson.tsx";
import { Library } from "./screens/Library.tsx";
import { ProgressScreen } from "./screens/Progress.tsx";
import { Review } from "./screens/Review.tsx";
import { SessionScreen } from "./screens/Session.tsx";
import { SettingsScreen } from "./screens/Settings.tsx";
import { TalkScreen } from "./screens/Talk.tsx";
import { Thesaurus } from "./screens/Thesaurus.tsx";
import { Login, Welcome } from "./screens/Welcome.tsx";

const path = () => location.hash.replace(/^#/, "").split("/").filter(Boolean);

function Shell() {
  const [status, setStatusRaw] = useState<Status | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [locked, setLocked] = useState(false);
  const [route, setRoute] = useState(path);
  const [note, setNote] = useState("");
  const timer = useRef(0);

  const setStatus = useCallback((s: Status) => {
    setLang(s.settings.ui);
    setStatusRaw(s);
  }, []);
  const refresh = useCallback(async () => {
    try {
      setStatus(await api.status());
      setError(null);
    } catch (e) {
      if ((e as { code?: string }).code !== "login") setError(e);
    }
  }, [setStatus]);
  const notify = useCallback((text: string) => {
    setNote(text);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setNote(""), 6000);
  }, []);

  useEffect(() => {
    void refresh();
    const onRoute = () => {
      setRoute(path());
      window.scrollTo(0, 0);
      document.getElementById("main")?.focus({ preventScroll: true });
      void refresh();
    };
    const onLogin = () => setLocked(true);
    window.addEventListener("hashchange", onRoute);
    window.addEventListener("vlot-login", onLogin);
    return () => {
      window.removeEventListener("hashchange", onRoute);
      window.removeEventListener("vlot-login", onLogin);
    };
  }, [refresh]);

  if (locked) return <Login onDone={() => { setLocked(false); void refresh(); }} />;
  if (!status) return <main className="page center">{error ? <Problem error={error} onRetry={refresh} /> : <Loading />}</main>;

  const app = { status, setStatus, refresh, notify };
  const [a, b, c] = route;
  if (!status.settings.onboarded) return <AppContext value={app}><Welcome /></AppContext>;
  if (a === "talk") return <AppContext value={app}><TalkScreen key={`${b}/${c}`} resourceId={Number(b) || null} mode={(c as Mode) || "chat"} /></AppContext>;

  const tabs = [["", "today"], ["library", "library"], ["thesaurus", "thesaurus"], ["review", "review"], ["progress", "progress"], ["settings", "settings"]] as const;
  const section = tabs.some(([to]) => to && to === a) ? a : a === "session" ? "progress" : a === "lesson" ? "library" : "";
  return (
    <AppContext value={app}>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }}>{t("next")}</a>
      <nav className="tabs">
        <a className="brand" href="#/" aria-label="Vlot"><img src="/icon.svg" alt="" width="28" height="28" />Vlot</a>
        {tabs.map(([to, name]) => (
          <a key={name} href={`#/${to}`} aria-current={section === to ? "page" : undefined}>
            <Icon name={name} />{name === "thesaurus" ? <><span className="long">{t(name)}</span><span className="short">{t("thesaurus.short")}</span></> : <span>{t(name as Key)}</span>}
            {name === "review" && status.dueCards > 0 && <b className="count">{status.dueCards}</b>}
          </a>
        ))}
      </nav>
      {error ? <div className="page"><Problem error={error} onRetry={refresh} /></div> : null}
      {a === "lesson" && b ? <Lesson key={b} id={Number(b)} tab={c} />
        : a === "session" && b ? <SessionScreen key={b} id={Number(b)} />
        : a === "library" ? <Library />
        : a === "thesaurus" ? <Thesaurus />
        : a === "review" ? <Review />
        : a === "progress" ? <ProgressScreen />
        : a === "settings" ? <SettingsScreen />
        : <Home />}
      <div className="toast" role="status" aria-live="polite">{note && <p>{note}</p>}</div>
    </AppContext>
  );
}

window.addEventListener("unhandledrejection", (e) => console.error(explain(e.reason), e.reason));
createRoot(document.getElementById("root")!).render(<Shell />);
