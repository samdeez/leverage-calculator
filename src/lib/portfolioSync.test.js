import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cacheStore, addPortfolio, deletePortfolio, moveWallet, portfolioOf, portfoliosStore, resolveActive, storesReady, walletsIn, walletsStore } from "./portfolioStore";
import { getSyncStatus, syncWallets, toHoldings } from "./portfolioSync";
import { windowLimiter, withDeadline } from "./http";
import { DEFAULT_SETTINGS, getSettings, setSettings } from "./settingsStore";

const SOL = "So11111111111111111111111111111111111111112";
const json = (body, status = 200) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
const wallet = (id, address, extra) => ({ id, family: "solana", address, label: id, hidden: false, ...extra });

/** Fake services; `calls` records which endpoint each request hit. */
function network({ failFor } = {}) {
  const calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url, init) => {
      const u = String(url);
      const kind = u.includes("/holdings/") ? "holdings" : u.includes("/price/") ? "price" : u.includes("/tokens/") ? "meta" : "rpc";
      calls.push(kind);
      if (kind === "holdings") {
        if (failFor && u.includes(failFor)) return json({}, 400);
        return json({ amount: "2000000000", tokens: { MintA: [{ uiAmountString: "10" }] } });
      }
      if (kind === "price") return json({ [SOL]: { usdPrice: 100 }, MintA: { usdPrice: 3 } });
      if (kind === "meta") return json([{ id: "MintA", symbol: "AAA", name: "Token A", isVerified: true }]);
      return json({ jsonrpc: "2.0", id: JSON.parse(init.body).id, result: [] });
    })
  );
  return calls;
}

beforeEach(async () => {
  await storesReady;
  setSettings({ ...DEFAULT_SETTINGS, jupiterKey: "test" }); // the larger request window, so cases don't wait on each other
  cacheStore.set({});
  portfoliosStore.set([{ id: "main", name: "Main" }]);
});
afterEach(() => vi.unstubAllGlobals());

describe("syncWallets", () => {
  it("syncs every wallet once, with a single shared price request, then stops", async () => {
    walletsStore.set([wallet("w1", "Addr1"), wallet("w2", "Addr2")]);
    const calls = network();
    const run = syncWallets();
    expect(syncWallets()).toBe(run); // a second click joins the run
    await run;
    expect(calls.filter((c) => c === "holdings")).toHaveLength(2);
    expect(calls.filter((c) => c === "price")).toHaveLength(1);
    for (const id of ["w1", "w2"]) {
      const total = cacheStore.get()[id].holdings.reduce((s, h) => s + h.value, 0);
      expect(total).toBe(2 * 100 + 10 * 3);
    }
    expect(getSyncStatus()).toMatchObject({ running: false, phase: "done", errors: [] });
    const settled = calls.length;
    await new Promise((r) => setTimeout(r, 50));
    expect(calls.length).toBe(settled);
  });

  it("finishes and keeps the last balances when one wallet fails", async () => {
    walletsStore.set([wallet("w1", "Addr1"), wallet("w2", "Broken")]);
    cacheStore.set({ w2: { holdings: [{ id: `solana:${SOL}`, chain: "solana", assetId: SOL, amount: 1, price: 90, value: 90 }], fetchedAt: 5 } });
    network({ failFor: "Broken" });
    await syncWallets();
    const s = getSyncStatus();
    expect(s.running).toBe(false);
    expect(s.wallets).toMatchObject({ w1: "done", w2: "error" });
    expect(s.errors).toHaveLength(1);
    expect(cacheStore.get().w2).toMatchObject({ fetchedAt: 5 });
    expect(cacheStore.get().w2.holdings[0].amount).toBe(1);
  });

  it("values new balances with the last known price straight away", () => {
    const book = new Map([["solana:MintA", { price: 2, change24h: 5 }]]);
    const [h] = toHoldings([{ id: "solana:MintA", chain: "solana", assetId: "MintA", amount: 4 }], book, { MintA: { symbol: "AAA" } });
    expect(h).toMatchObject({ symbol: "AAA", price: 2, value: 8, priced: true });
  });
});

describe("portfolios", () => {
  it("groups wallets, treating unassigned ones as part of the first portfolio", () => {
    const list = [{ id: "main" }, { id: "x" }];
    const ws = [wallet("a", "A"), wallet("b", "B", { portfolioId: "x" }), wallet("c", "C", { portfolioId: "gone" })];
    expect(walletsIn("main", ws, list).map((w) => w.id)).toEqual(["a", "c"]);
    expect(walletsIn("x", ws, list).map((w) => w.id)).toEqual(["b"]);
    expect(walletsIn("all", ws, list)).toHaveLength(3);
    expect(resolveActive("gone", list)).toBe("main");
  });
  it("switches to a new portfolio, and moves its wallets back when it's deleted", () => {
    const p = addPortfolio("  Degen ");
    expect(p.name).toBe("Degen");
    expect(getSettings().activePortfolio).toBe(p.id);
    walletsStore.set([wallet("a", "A", { portfolioId: p.id })]);
    deletePortfolio(p.id);
    expect(portfoliosStore.get()).toHaveLength(1);
    expect(portfolioOf(walletsStore.get()[0], portfoliosStore.get())).toBe("main");
    expect(getSettings().activePortfolio).toBe("main");
    deletePortfolio("main");
    expect(portfoliosStore.get()).toHaveLength(1); // the last one can't be deleted
  });
  it("reorders among the wallets on screen, skipping other portfolios", () => {
    walletsStore.set([wallet("a", "A"), wallet("b", "B", { portfolioId: "x" }), wallet("c", "C")]);
    moveWallet("c", -1, ["a", "c"]);
    expect(walletsStore.get().map((w) => w.id)).toEqual(["c", "b", "a"]);
  });
});

describe("request pacing", () => {
  it("lets a burst through and delays only the overflow", async () => {
    const limit = windowLimiter(() => 3, 120);
    const t = Date.now();
    const at = await Promise.all([1, 2, 3, 4].map(() => limit(() => Date.now() - t)));
    expect(at[2]).toBeLessThan(60);
    expect(at[3]).toBeGreaterThanOrEqual(115);
  });
  it("gives up on a step that never answers", async () => {
    await expect(withDeadline(new Promise(() => {}), 30, "Balance request")).rejects.toThrow(/Balance request took longer/);
  });
});
