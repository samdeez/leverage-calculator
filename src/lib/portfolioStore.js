// Persistent portfolio data (IndexedDB) and the operations on it.
import { createIdbStore, uid } from "./idbStore";
import { getSettings, setSettings } from "./settingsStore";

/** [{ id, family, address, label, chains?, hidden, portfolioId?, addedAt }] */
export const walletsStore = createIdbStore("wallets.v1", []);
/** { [walletId]: { holdings, lamports, source, warnings, fetchedAt, error } } */
export const cacheStore = createIdbStore("walletCache.v1", {});
/** [{ t, total, wallets: { [walletId]: usd } }] */
export const historyStore = createIdbStore("history.v1", []);
/** { [walletId]: { events, syncedAt, stats, error, exhausted } } */
export const eventsStore = createIdbStore("events.v1", {});
/** [{ id, name }]: named groups of wallets. There is always at least one. */
export const portfoliosStore = createIdbStore("portfolios.v1", [{ id: "main", name: "Main" }]);

export const ALL = "all";
export const storesReady = Promise.all([walletsStore, cacheStore, historyStore, eventsStore, portfoliosStore].map((s) => s.ready));

const omit = (obj, id) => {
  const { [id]: _drop, ...rest } = obj;
  return rest;
};

/** The portfolio a wallet belongs to; unassigned or orphaned wallets fall in the first one. */
export const portfolioOf = (wallet, portfolios) =>
  portfolios.some((p) => p.id === wallet.portfolioId) ? wallet.portfolioId : portfolios[0]?.id;

/** Wallets shown for a portfolio id (or every wallet for "all"). */
export const walletsIn = (id, wallets, portfolios) => (id === ALL ? wallets : wallets.filter((w) => portfolioOf(w, portfolios) === id));

/** The active id, falling back to the first portfolio if it was deleted. */
export const resolveActive = (id, portfolios) => (id === ALL || portfolios.some((p) => p.id === id) ? id : portfolios[0]?.id);

export function addPortfolio(name) {
  const p = { id: uid(), name: name.trim().slice(0, 24) || "Portfolio" };
  portfoliosStore.set((list) => [...list, p]);
  setSettings({ activePortfolio: p.id });
  return p;
}

export const renamePortfolio = (id, name) =>
  portfoliosStore.set((list) => list.map((p) => (p.id === id ? { ...p, name: name.trim().slice(0, 24) || p.name } : p)));

/** Delete a portfolio; its wallets move to the first remaining one. */
export function deletePortfolio(id) {
  const portfolios = portfoliosStore.get();
  if (portfolios.length < 2) return;
  const rest = portfolios.filter((p) => p.id !== id);
  walletsStore.set((list) => list.map((w) => (portfolioOf(w, portfolios) === id ? { ...w, portfolioId: rest[0].id } : w)));
  portfoliosStore.set(rest);
  if (getSettings().activePortfolio === id) setSettings({ activePortfolio: rest[0].id });
}

export function createWallet(w) {
  const wallet = { id: uid(), addedAt: Date.now(), hidden: false, ...w };
  walletsStore.set((list) => [...list, wallet]);
  return wallet;
}

export const updateWallet = (id, patch) => walletsStore.set((list) => list.map((w) => (w.id === id ? { ...w, ...patch } : w)));

export function removeWallet(id) {
  walletsStore.set((list) => list.filter((w) => w.id !== id));
  eventsStore.set((s) => omit(s, id));
  cacheStore.set((s) => omit(s, id));
}

/** Swap a wallet with its neighbour among the wallets currently shown. */
export function moveWallet(id, dir, shownIds) {
  const other = shownIds[shownIds.indexOf(id) + dir];
  if (!other) return;
  walletsStore.set((list) => {
    const next = list.slice();
    const i = next.findIndex((w) => w.id === id);
    const j = next.findIndex((w) => w.id === other);
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  });
}
