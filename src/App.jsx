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
import Market from "./features/market/Market";
import Portfolio from "./features/portfolio/Portfolio";
import Tools, { AlertWatcher } from "./features/tools/Tools";
import Trade from "./features/trade/Trade";
import WalletButton from "./features/trade/WalletButton";
import { useHotkeys } from "./hooks/useHotkeys";
import { usePersistentState } from "./hooks/usePersistentState";
import { toNumStr } from "./lib/math";
import { lsGet, lsSet } from "./lib/storage";
import { setSettings, useSettings } from "./lib/settingsStore";

const SECTIONS = [
  { id: "trade", label: "Trade", combo: "1" },
  { id: "portfolio", label: "Portfolio", combo: "2" },
  { id: "market", label: "Market", combo: "3" },
  { id: "calculate", label: "Calculate", combo: "4" },
];

// Everything under Calculate.
const TABS = [
  { id: "spot", label: "Spot", combo: "5" },
  { id: "leverage", label: "Leverage", combo: "6" },
  { id: "tools", label: "Tools", combo: "7" },
  { id: "dream", label: "$1M Dream", combo: "8" },
];

const TAB_KEY = "levcal:tab.v1";
const SECTION_KEY = "levcal:section.v1";

// Decide where to start, before the saved place is read: a shared calculator
// link wins, and Portfolio and Ideas used to be saved as tabs of Calculate.
{
  const link = /^#(spot|leverage)\?/.exec(window.location.hash);
  const saved = lsGet(TAB_KEY, "spot");
  if (link) {
    lsSet(TAB_KEY, link[1]);
    lsSet(SECTION_KEY, "calculate");
  } else if (!TABS.some((t) => t.id === saved)) {
    const moved = { portfolio: "portfolio", ideas: "market" }[saved];
    if (moved && lsGet(SECTION_KEY, "") === "calculate") lsSet(SECTION_KEY, moved);
    lsSet(TAB_KEY, "spot");
  }
}

function Shell() {
  const [tab, setTab] = usePersistentState(TAB_KEY, "spot");
  const [section, setSection] = usePersistentState(SECTION_KEY, "trade");
  const screen = section === "calculate" ? tab : section;
  const [visited, setVisited] = useState(() => new Set([screen]));
  const [modal, setModal] = useState(null);
  const [incoming, setIncoming] = useState(null);
  const settings = useSettings();
  const toast = useToast();

  useEffect(() => {
    // Market's ideas look at your holdings too.
    if (section === "portfolio" || section === "market") syncOnce();
  }, [section]);

  // Each screen keeps its own scroll position, like screens in an app.
  const scrolls = useRef({});
  const shown = useRef(screen);
  useLayoutEffect(() => {
    if (shown.current === screen) return;
    shown.current = screen;
    window.scrollTo(0, scrolls.current[screen] || 0);
  }, [screen]);

  const go = useCallback(
    (id) => {
      scrolls.current[shown.current] = window.scrollY;
      setVisited((v) => (v.has(id) ? v : new Set(v).add(id)));
      if (TABS.some((t) => t.id === id)) {
        setTab(id);
        setSection("calculate");
      } else setSection(id);
    },
    [setTab, setSection]
  );
  const goSection = (id) => go(id === "calculate" ? tab : id);

  const sendToCalc = (mode, patch) => {
    go(mode);
    scrolls.current[mode] = 0;
    setIncoming({ mode, patch, nonce: Date.now() });
  };

  useHotkeys("Global", [
    ...SECTIONS.map((x) => ({ id: x.id, keys: [x.combo, `alt+${x.combo}`], label: `Go to ${x.label}`, run: () => goSection(x.id) })),
    ...TABS.map((t) => ({ id: t.id, keys: [t.combo, `alt+${t.combo}`], label: `Go to ${t.label}`, run: () => go(t.id) })),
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
        {section === "calculate" && <SubTabs tabs={TABS} active={tab} onSelect={go} />}
        {section !== "trade" && (
          <LiveTicker
            onPick={(asset, price) => {
              const mode = tab === "leverage" ? "leverage" : "spot";
              sendToCalc(mode, { asset, ...(price ? { entry: toNumStr(price, 8) } : {}) });
            }}
          />
        )}
        {["trade", "portfolio", "market", ...TABS.map((t) => t.id)].map((id) => {
          const active = id === screen;
          // Screens are built on first visit and then kept, with their state.
          return visited.has(id) || active ? (
            <div key={id} role="tabpanel" hidden={!active}>
              {id === "trade" && <Trade active={active} />}
              {id === "portfolio" && <Portfolio active={active} openInCalculator={(patch) => sendToCalc("spot", patch)} />}
              {id === "market" && <Market active={active} openCalc={sendToCalc} />}
              {(id === "spot" || id === "leverage") && <TradeCalculator mode={id} active={active} incoming={incoming} />}
              {id === "tools" && <Tools active={active} loadScenario={sendToCalc} />}
              {id === "dream" && <Dream openCalc={sendToCalc} />}
            </div>
          ) : null;
        })}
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
