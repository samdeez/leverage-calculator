// Portfolio view model: derives what the UI shows from the persisted stores.
// Syncing itself lives in lib/portfolioSync.js and runs once per page load.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useLivePrices } from "../hooks/useLivePrice";
import { solanaSocket } from "../lib/chains/solana";
import { ALL, cacheStore, eventsStore, historyStore, portfolioOf, portfoliosStore, resolveActive, storesReady, walletsIn, walletsStore } from "../lib/portfolioStore";
import { dayChange } from "../lib/math";
import { applyLamports, syncWallets, takeSnapshot } from "../lib/portfolioSync";
import { setSettings, useSettings } from "../lib/settingsStore";

const Ctx = createContext(null);
let startedInitialSync = false;

/**
 * The one automatic sync per page load. It runs when Portfolio or Market is
 * first opened rather than on Trade, where swap quotes need the shared request allowance.
 */
export function syncOnce() {
  storesReady.then(() => {
    if (startedInitialSync) return;
    startedInitialSync = true;
    if (walletsStore.get().length) syncWallets();
  });
}

/** Total, 24h change and merged assets for a set of wallets. */
function summarize(wallets, byWallet) {
  const assets = new Map();
  let total = 0;
  let change = null; // unknown until some holding has a 24h change
  for (const w of wallets) {
    const wv = byWallet[w.id];
    if (w.hidden || !wv) continue;
    total += wv.total;
    if (wv.change != null) change = (change ?? 0) + wv.change;
    for (const h of wv.holdings) {
      const cur = assets.get(h.id);
      if (cur) {
        cur.amount += h.amount;
        cur.value += h.value;
        cur.wallets.push(w.id);
      } else assets.set(h.id, { ...h, wallets: [w.id] });
    }
  }
  return { total, change, assets: [...assets.values()].sort((a, b) => b.value - a.value) };
}

export function PortfolioProvider({ children }) {
  const allWallets = walletsStore.use();
  const portfolios = portfoliosStore.use();
  const cache = cacheStore.use();
  const history = historyStore.use();
  const events = eventsStore.use();
  const settings = useSettings();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    storesReady.then(() => setReady(true));
  }, []);

  /* -------------------------------------------------- optional live SOL */

  useEffect(() => {
    solanaSocket.restart();
  }, [settings.solanaRpc, settings.solanaWs]);
  const solKey = allWallets
    .filter((w) => w.family === "solana")
    .map((w) => w.id)
    .join(",");
  useEffect(() => {
    if (!settings.liveWallets) return undefined;
    const unsubs = walletsStore
      .get()
      .filter((w) => w.family === "solana")
      .map((w) => solanaSocket.watchWallet(w.address, (lamports) => applyLamports(w.id, lamports)));
    return () => unsubs.forEach((u) => u());
  }, [solKey, settings.liveWallets]);

  /* ------------------------------------------------------ derived values */

  const liveSymbols = useMemo(() => {
    const set = new Set();
    for (const c of Object.values(cache)) for (const h of c.holdings || []) if (h.liveSymbol) set.add(h.liveSymbol);
    return [...set];
  }, [cache]);
  // Totals follow the price stream calmly: every few seconds, not every tick.
  const ticks = useLivePrices(liveSymbols, 3000);

  const byWallet = useMemo(() => {
    const out = {};
    for (const w of allWallets) {
      const entry = cache[w.id];
      const holdings = (entry?.holdings || []).map((h) => {
        const t = h.liveSymbol && ticks[h.liveSymbol];
        if (!t?.price) return h;
        return { ...h, price: t.price, value: h.amount * t.price, change24h: t.change ?? h.change24h, live: true };
      });
      holdings.sort((a, b) => b.value - a.value);
      const total = holdings.reduce((s, h) => s + h.value, 0);
      out[w.id] = { ...entry, holdings, total, change: dayChange(holdings) };
    }
    return out;
  }, [allWallets, cache, ticks]);

  const activeId = resolveActive(settings.activePortfolio, portfolios);
  const wallets = useMemo(() => walletsIn(activeId, allWallets, portfolios), [activeId, allWallets, portfolios]);
  const summary = useMemo(() => summarize(wallets, byWallet), [wallets, byWallet]);
  const overall = useMemo(() => (activeId === ALL ? summary : summarize(allWallets, byWallet)), [activeId, summary, allWallets, byWallet]);
  const portfolioTotals = useMemo(() => {
    const out = { [ALL]: overall.total };
    for (const p of portfolios) out[p.id] = 0;
    for (const w of allWallets) if (!w.hidden) out[portfolioOf(w, portfolios)] += byWallet[w.id]?.total || 0;
    return out;
  }, [portfolios, allWallets, byWallet, overall.total]);

  // Current USD price per asset key (lower-cased), for valuing past changes.
  const priceMap = useMemo(() => {
    const m = new Map();
    for (const wv of Object.values(byWallet)) for (const h of wv.holdings) if (h.price) m.set(h.id.toLowerCase(), h.price);
    return m;
  }, [byWallet]);
  const priceOf = useCallback((key) => priceMap.get(String(key).toLowerCase()), [priceMap]);

  /* --------------------------------------------------- history snapshots */

  const byWalletRef = useRef(byWallet);
  byWalletRef.current = byWallet;
  useEffect(() => {
    if (!ready) return undefined;
    const id = setInterval(() => takeSnapshot((w) => byWalletRef.current[w]?.total ?? 0), 60000);
    return () => clearInterval(id);
  }, [ready]);

  const value = useMemo(
    () => ({
      ready,
      portfolios,
      activeId,
      setActive: (id) => setSettings({ activePortfolio: id }),
      portfolioTotals,
      wallets,
      allWallets,
      byWallet,
      summary,
      overall,
      history,
      events,
      priceOf,
    }),
    [ready, portfolios, activeId, portfolioTotals, wallets, allWallets, byWallet, summary, overall, history, events, priceOf]
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const usePortfolio = () => useContext(Ctx);
