// Portfolio sync: one finite run, started when the page loads or by Refresh.
//
//   1. balances  every wallet in parallel, shown as each one arrives
//   2. prices    one request round covering all wallets' tokens, biggest first
//      activity  recent transactions, at the same time (different services)
//
// Nothing polls and nothing restarts a run on its own. Each wallet step has a
// deadline, so a run always finishes and says what failed.
import { useSyncExternalStore } from "react";
import { enrichEvents, explainError, fetchEvents, mergeEvents } from "./activity";
import { fetchBalances } from "./chains";
import { coingeckoPrices } from "./chains/evm";
import { addSnapshot } from "./history";
import { pool, withDeadline } from "./http";
import { jupPrices, jupTokenMeta, loadMeta } from "./jupiter";
import { cacheStore, eventsStore, historyStore, portfoliosStore, storesReady, walletsIn, walletsStore } from "./portfolioStore";
import { getSettings } from "./settingsStore";

const BALANCE_DEADLINE = 45000;
const PRICE_DEADLINE = 60000;
const ACTIVITY_DEADLINE = 90000;
const PAGE = 100;

/* ------------------------------------------------------------------ status */

const IDLE = { running: false, phase: "idle", pricing: false, done: 0, total: 0, finishedAt: 0, wallets: {}, errors: [] };
let status = IDLE;
const listeners = new Set();
const setStatus = (patch) => {
  status = { ...status, ...patch };
  listeners.forEach((l) => l());
};
/** walletId -> "queued" | "balances" | "activity" | "done" | "error" */
const markWallet = (id, step) => setStatus({ wallets: { ...status.wallets, [id]: step } });

export const getSyncStatus = () => status;
const subscribe = (l) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const useSyncStatus = () => useSyncExternalStore(subscribe, getSyncStatus, getSyncStatus);

/* ------------------------------------------------------------------- prices */

/** Last known price per asset across all cached wallets. */
function priceBook() {
  const book = new Map();
  for (const c of Object.values(cacheStore.get())) for (const h of c.holdings || []) if (h.price) book.set(h.id, h);
  return book;
}

/** Rows → holdings, using the last known price until fresh ones arrive. */
export function toHoldings(rows, book, meta = {}) {
  return rows.map((r) => {
    const known = book.get(r.id);
    const m = r.chain === "solana" ? meta[r.assetId] : null;
    const price = known?.price || 0;
    return {
      ...r,
      symbol: r.symbol || m?.symbol || r.assetId.slice(0, 4),
      name: r.name || m?.name || "Unknown token",
      icon: m?.icon || known?.icon,
      verified: r.verified ?? !!m?.verified,
      price,
      priced: price > 0,
      value: r.amount * price,
      change24h: known?.change24h ?? null,
    };
  });
}

/**
 * Apply updates to the holdings of these wallets. `update(h)` returns the
 * fields to change, or undefined to leave a holding alone.
 */
function patchHoldings(ids, update) {
  cacheStore.set((c) => {
    const next = { ...c };
    for (const id of ids) {
      if (!next[id]) continue;
      next[id] = {
        ...next[id],
        holdings: next[id].holdings.map((h) => {
          const u = update(h);
          if (!u) return h;
          const merged = { ...h, ...u };
          return { ...merged, priced: merged.price > 0, value: merged.amount * merged.price };
        }),
      };
    }
    return next;
  });
}

/** One price and name round for every token the given wallets hold. Returns what failed. */
async function refreshPrices(ids) {
  const held = ids.flatMap((id) => cacheStore.get()[id]?.holdings || []).sort((a, b) => b.value - a.value);
  const sol = held.filter((h) => h.chain === "solana");
  // What's worth the most is priced first, then tokens never priced before.
  const mints = [...sol.filter((h) => h.price), ...sol.filter((h) => !h.price)].map((h) => h.assetId);
  const cgIds = held.map((h) => h.cg).filter(Boolean);

  const tasks = [
    mints.length &&
      jupPrices(mints, (part) =>
        patchHoldings(ids, (h) => {
          if (h.chain !== "solana" || !(h.assetId in part)) return undefined;
          const p = part[h.assetId];
          return { price: p?.usdPrice || 0, change24h: p?.priceChange24h ?? null };
        })
      ),
    cgIds.length &&
      coingeckoPrices(cgIds).then((res) =>
        patchHoldings(ids, (h) => (res[h.cg] ? { price: res[h.cg].usd, change24h: res[h.cg].usd_24h_change ?? null } : undefined))
      ),
    mints.length &&
      jupTokenMeta(mints).then((meta) =>
        patchHoldings(ids, (h) => {
          const m = h.chain === "solana" && meta[h.assetId];
          return m ? { icon: m.icon || h.icon, ...(h.liveSymbol ? {} : { symbol: m.symbol, name: m.name, verified: !!m.verified }) } : undefined;
        })
      ),
  ];
  const [jup, cg] = await Promise.allSettled(tasks.map((t) => t || null));
  return [jup.status === "rejected" && "Solana prices", cg.status === "rejected" && "EVM/BTC prices"].filter(Boolean);
}

/* ---------------------------------------------------------------- snapshots */

/** Record every wallet's value for the "Tracked" history, at most every few minutes. */
export function takeSnapshot(valueOf = (id) => (cacheStore.get()[id]?.holdings || []).reduce((s, h) => s + h.value, 0)) {
  const known = walletsStore.get().filter((w) => cacheStore.get()[w.id]?.fetchedAt);
  if (!known.length) return;
  const wallets = Object.fromEntries(known.map((w) => [w.id, valueOf(w.id)]));
  const total = known.reduce((s, w) => s + (w.hidden ? 0 : wallets[w.id]), 0);
  const gap = Math.max(1, Number(getSettings().snapshotMin) || 5) * 60000;
  const next = addSnapshot(historyStore.get(), { t: Date.now(), total, wallets }, gap);
  if (next !== historyStore.get()) historyStore.set(next);
}

/* -------------------------------------------------------------------- steps */

const exists = (id) => walletsStore.get().some((w) => w.id === id);
const sourceName = (w) => (w.family === "evm" ? "EVM explorer" : w.family === "bitcoin" ? "mempool.space" : "Solana RPC");
const knownPrice = (key) => {
  for (const c of Object.values(cacheStore.get())) for (const h of c.holdings || []) if (h.id === key) return h.price;
  return undefined;
};

async function syncBalances(w) {
  markWallet(w.id, "balances");
  try {
    const res = await withDeadline(fetchBalances(w), BALANCE_DEADLINE, "Balance request");
    const meta = await loadMeta();
    if (!exists(w.id)) return;
    cacheStore.set((c) => ({
      ...c,
      [w.id]: { holdings: toHoldings(res.rows, priceBook(), meta), lamports: res.lamports, source: res.source, warnings: res.warnings, fetchedAt: Date.now(), error: null },
    }));
  } catch (err) {
    const error = err instanceof TypeError ? "Balance service unreachable from this network" : err.name === "AbortError" ? "Balance request timed out" : err.message || String(err);
    if (exists(w.id)) cacheStore.set((c) => ({ ...c, [w.id]: { holdings: [], ...c[w.id], error } }));
    setStatus({ errors: [...status.errors, `${w.label}: ${error}`] });
    markWallet(w.id, "error");
  } finally {
    setStatus({ done: status.done + 1 });
  }
}

async function syncActivity(w) {
  if (status.wallets[w.id] !== "error") markWallet(w.id, "activity");
  const cur = eventsStore.get()[w.id];
  const newest = w.family === "solana" && !cur?.stats?.incomplete ? cur?.events?.[0]?.id : undefined;
  try {
    const { events: fresh, stats } = await withDeadline(fetchEvents(w, { newest, limit: PAGE }), ACTIVITY_DEADLINE, "Loading transactions");
    if (!exists(w.id)) return;
    // A full page of new transactions means older new ones were skipped. Restart
    // the list from this page so it stays gap-free; "Load older" fills the rest.
    const gap = newest && stats.signatures >= PAGE;
    eventsStore.set((s) => ({
      ...s,
      [w.id]: { events: mergeEvents(gap ? [] : s[w.id]?.events, fresh), syncedAt: Date.now(), error: null, stats, exhausted: gap ? false : s[w.id]?.exhausted },
    }));
  } catch (err) {
    if (exists(w.id)) {
      eventsStore.set((s) => ({ ...s, [w.id]: { events: [], ...s[w.id], syncedAt: Date.now(), error: explainError(err, sourceName(w)) } }));
    }
  } finally {
    if (status.wallets[w.id] !== "error") markWallet(w.id, "done");
    setStatus({ done: status.done + 1 });
  }
}

/** Resolve token names for all new events in one go. Runs after "Up to date": it's cosmetic. */
async function enrichAll(ids) {
  const all = eventsStore.get();
  const raw = ids.flatMap((id) => (all[id]?.events || []).filter((e) => e.chain === "solana" && !e.enriched));
  if (!raw.length) return;
  const named = new Map((await enrichEvents(raw, knownPrice)).map((e) => [e.id, e]));
  eventsStore.set((s) => {
    const next = { ...s };
    for (const id of ids) if (next[id]) next[id] = { ...next[id], events: next[id].events.map((e) => (e.enriched ? e : named.get(e.id) || e)) };
    return next;
  });
}

/* ---------------------------------------------------------------------- run */

const queued = new Set();
let current = null;

/** Sync these wallets (all when omitted). Joins the run in progress, if any. */
export function syncWallets(ids) {
  for (const id of ids || walletsStore.get().map((w) => w.id)) queued.add(id);
  current ||= drain().finally(() => (current = null));
  return current;
}

async function drain() {
  await storesReady;
  while (queued.size) {
    // The portfolio on screen goes first.
    const all = walletsStore.get();
    const front = new Set(walletsIn(getSettings().activePortfolio, all, portfoliosStore.get()).map((w) => w.id));
    const batch = all.filter((w) => queued.has(w.id)).sort((a, b) => front.has(b.id) - front.has(a.id));
    queued.clear();
    if (batch.length) await run(batch);
  }
}

async function run(batch) {
  const ids = batch.map((w) => w.id);
  setStatus({ running: true, phase: "balances", done: 0, total: batch.length, errors: [], wallets: Object.fromEntries(ids.map((id) => [id, "queued"])) });
  try {
    await pool(batch, 5, syncBalances);
    setStatus({ phase: "activity", pricing: true, done: 0 });
    const prices = withDeadline(refreshPrices(ids), PRICE_DEADLINE, "Prices")
      .catch(() => ["some prices"])
      .then((failed) => {
        if (failed.length) setStatus({ errors: [...status.errors, `Could not update ${failed.join(" and ")}; showing the last known ones`] });
        setStatus({ pricing: false });
        takeSnapshot();
      });
    await pool(batch, 3, syncActivity);
    await prices;
  } finally {
    setStatus({ running: false, pricing: false, phase: "done", finishedAt: Date.now() });
    enrichAll(ids).catch(() => {});
  }
}

/* ------------------------------------------------------------- older events */

/** Wallet families whose explorers support paging back through history. */
export const canLoadOlder = (w) => w.family === "solana" || w.family === "bitcoin";

/** Fetch the next page of older transactions, before the oldest cached one. */
export async function loadOlderEvents(w) {
  const list = eventsStore.get()[w.id]?.events || [];
  const oldest = [...list].reverse().find((e) => !e.pending);
  if (!oldest) return syncWallets([w.id]);
  try {
    const { events: raw } = await withDeadline(fetchEvents(w, { before: oldest.id, limit: PAGE }), ACTIVITY_DEADLINE, "Loading transactions");
    const fresh = await enrichEvents(raw, knownPrice);
    eventsStore.set((s) => ({ ...s, [w.id]: { ...s[w.id], events: mergeEvents(s[w.id]?.events, fresh), exhausted: raw.length === 0, olderError: null } }));
  } catch (err) {
    eventsStore.set((s) => ({ ...s, [w.id]: { ...s[w.id], olderError: explainError(err, sourceName(w)) } }));
  }
}

/** Apply a SOL balance pushed by the WebSocket (opt-in). */
export function applyLamports(walletId, lamports) {
  if (typeof lamports !== "number") return;
  const entry = cacheStore.get()[walletId];
  if (!entry || entry.lamports == null || entry.lamports === lamports) return;
  const delta = (lamports - entry.lamports) / 1e9;
  const holdings = entry.holdings.map((h) => (h.liveSymbol === "SOL" ? { ...h, amount: h.amount + delta, value: (h.amount + delta) * h.price } : h));
  cacheStore.set((c) => ({ ...c, [walletId]: { ...entry, lamports, holdings } }));
}
