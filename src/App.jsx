import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import LiveTicker from "./components/LiveTicker";
import SettingsModal from "./components/SettingsModal";
import ShortcutHelp from "./components/ShortcutHelp";
import TabBar, { SubTabs } from "./components/TabBar";
import { Kbd } from "./components/ui";
import { PortfolioProvider, syncOnce } from "./context/Portfolio";
import { ToastProvider, useToast } from "./context/Toast";
import TradeCalculator from "./features/calculator/TradeCalculator";
import Dream from "./features/dream/Dream";
import Ideas from "./features/ideas/Ideas";
import Portfolio from "./features/portfolio/Portfolio";
import Tools, { AlertWatcher } from "./features/tools/Tools";
import Trade from "./features/trade/Trade";
import WalletButton from "./features/trade/WalletButton";
import { useHotkeys } from "./hooks/useHotkeys";
import { usePersistentState } from "./hooks/usePersistentState";
import { toNumStr } from "./lib/math";
import { setSettings, useSettings } from "./lib/settingsStore";

const SECTIONS = [
  { id: "trade", label: "Trade", combo: "0" },
  { id: "calculate", label: "Calculate", combo: "9" },
];

// Everything under Calculate.
const TABS = [
  { id: "spot", label: "Spot" },
  { id: "leverage", label: "Leverage" },
  { id: "portfolio", label: "Portfolio" },
  { id: "tools", label: "Tools" },
  { id: "ideas", label: "Ideas" },
  { id: "dream", label: "$1M Dream", short: "$1M" },
];

function Shell() {
  const initialTab = () => {
    const m = /^#(spot|leverage)\?/.exec(window.location.hash);
    return m ? m[1] : undefined;
  };
  const [tab, setTab] = usePersistentState("levcal:tab.v1", () => initialTab() || "spot");
  // Trade is the front page; shared calculator links still open the calculator.
  const [section, setSection] = usePersistentState("levcal:section.v1", () => (initialTab() ? "calculate" : "trade"));
  const calculating = section === "calculate";
  const [visited, setVisited] = useState(() => new Set(calculating ? ["trade", tab] : ["trade"]));
  const [modal, setModal] = useState(null);
  const [incoming, setIncoming] = useState(null);
  const settings = useSettings();
  const toast = useToast();

  useEffect(() => {
    if (calculating) syncOnce();
  }, [calculating]);

  // Each screen keeps its own scroll position, like screens in an app.
  const screen = calculating ? tab : "trade";
  const scrolls = useRef({});
  const shown = useRef(screen);
  useLayoutEffect(() => {
    if (shown.current === screen) return;
    shown.current = screen;
    window.scrollTo(0, scrolls.current[screen] || 0);
  }, [screen]);

  const leave = useCallback((id) => {
    scrolls.current[shown.current] = window.scrollY;
    setVisited((v) => (v.has(id) ? v : new Set(v).add(id)));
  }, []);
  const go = useCallback(
    (id) => {
      leave(id);
      setTab(id);
      setSection("calculate");
    },
    [leave, setTab, setSection]
  );
  const goSection = (id) => {
    if (id === "calculate") return go(tab);
    leave("trade");
    setSection("trade");
  };

  const sendToCalc = (mode, patch) => {
    go(mode);
    scrolls.current[mode] = 0;
    setIncoming({ mode, patch, nonce: Date.now() });
  };

  useHotkeys("Global", [
    ...SECTIONS.map((x) => ({ id: x.id, keys: [x.combo, `alt+${x.combo}`], label: `Go to ${x.label}`, run: () => goSection(x.id) })),
    ...TABS.map((t, i) => ({
      id: `tab${i}`,
      keys: [String(i + 1), `alt+${i + 1}`],
      label: `Go to ${t.label}`,
      run: () => go(t.id),
    })),
    { id: "help", keys: ["?"], label: "Show shortcuts", run: () => setModal("help") },
    { id: "settings", keys: [","], label: "Settings", run: () => setModal("settings") },
    {
      id: "privacy",
      keys: ["h"],
      label: "Hide / show balances",
      run: () => {
        setSettings((s) => ({ privacy: !s.privacy }));
        toast(settings.privacy ? "Balances visible" : "Privacy mode on");
      },
    },
    { id: "hints", keys: ["shift+k"], label: "Toggle hint badges", run: () => setSettings((s) => ({ showHints: !s.showHints })) },
    {
      id: "blur",
      keys: ["escape"],
      label: "Leave input",
      hidden: true,
      run: () => {
        if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
        else return false;
      },
    },
  ]);

  return (
    <div className="container-wrapper">
      <header className="appHeader">
        <h1>Levcal</h1>
        <TabBar tabs={SECTIONS} active={section} onSelect={goSection} />
        <WalletButton />
        <div className="headerActions">
          <button type="button" className={`ghost ${settings.privacy ? "on" : ""}`} title="Privacy mode" onClick={() => setSettings((s) => ({ privacy: !s.privacy }))}>
            {settings.privacy ? "◌" : "◉"} <Kbd combo="h" />
          </button>
          <button type="button" className="ghost" title="Keyboard shortcuts" onClick={() => setModal("help")}>
            ? <Kbd combo="?" />
          </button>
          <button type="button" className="ghost" title="Settings" onClick={() => setModal("settings")}>
            ⚙ <Kbd combo="," />
          </button>
        </div>
      </header>

      <main>
        <div hidden={calculating}>
          <Trade active={!calculating} />
        </div>
        <div hidden={!calculating}>
          <SubTabs tabs={TABS} active={tab} onSelect={go} />
          {calculating && (
            <LiveTicker
              onPick={(asset, price) => {
                const mode = tab === "leverage" ? "leverage" : "spot";
                sendToCalc(mode, { asset, ...(price ? { entry: toNumStr(price, 8) } : {}) });
              }}
            />
          )}
          {TABS.map((t) => {
            const active = calculating && tab === t.id;
            return visited.has(t.id) || active ? (
              <div key={t.id} role="tabpanel" hidden={tab !== t.id}>
                {(t.id === "spot" || t.id === "leverage") && <TradeCalculator mode={t.id} active={active} incoming={incoming} />}
                {t.id === "portfolio" && <Portfolio active={active} openInCalculator={(patch) => sendToCalc("spot", patch)} />}
                {t.id === "dream" && <Dream openCalc={(mode, patch) => sendToCalc(mode, patch)} />}
                {t.id === "ideas" && <Ideas active={active} openCalc={(mode, patch) => sendToCalc(mode, patch)} />}
                {t.id === "tools" && <Tools active={active} loadScenario={(mode, state) => sendToCalc(mode, state)} />}
              </div>
            ) : null;
          })}
        </div>
      </main>

      <footer className="appFooter muted tiny">
        Press <Kbd combo="?" className="always" /> for shortcuts · data stays in your browser
      </footer>

      {modal === "help" && <ShortcutHelp onClose={() => setModal(null)} />}
      {modal === "settings" && <SettingsModal onClose={() => setModal(null)} />}
      <AlertWatcher />
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <PortfolioProvider>
        <Shell />
      </PortfolioProvider>
    </ToastProvider>
  );
}
