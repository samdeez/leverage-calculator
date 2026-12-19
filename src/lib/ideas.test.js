import { describe, expect, it } from "vitest";
import { assessToken, generateIdeas, safeLeverage } from "./ideas";

const fng = (v) => Array.from({ length: 7 }, (_, i) => ({ value: v, label: v <= 25 ? "Extreme Fear" : v >= 75 ? "Extreme Greed" : "Neutral", t: i }));
const major = (o) => ({ symbol: "SOL", price: 100, ch24h: 0, ch7d: 0, ch30d: 0, high24h: 102, low24h: 98, ...o });
const token = (o = {}) => ({
  mint: "M1",
  symbol: "GOOD",
  price: 0.1,
  mcap: 5e6,
  liquidity: 500e3,
  organic: 70,
  verified: true,
  tags: [],
  stats: { priceChange: 8, buyVolume: 150e3, sellVolume: 100e3, numNetBuyers: 30 },
  audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true, topHoldersPercentage: 20 },
  ...o,
});
const ids = (ideas) => ideas.map((i) => i.id);

describe("generateIdeas", () => {
  it("suggests slow accumulation in extreme fear, profit-taking in greed", () => {
    const fear = generateIdeas({ fng: fng(12), majors: [major({})] });
    expect(fear[0].id).toBe("regime-fear");
    expect(fear[0].actions[0].patch).toMatchObject({ asset: "SOL", dcaOrders: "5" });
    expect(ids(generateIdeas({ fng: fng(82) }))).toContain("regime-greed");
  });

  it("spots a bounce setup with entry, target, stop and an alert", () => {
    const [idea] = generateIdeas({ majors: [major({ ch7d: -20, ch24h: 3, low24h: 95 })] });
    expect(idea.id).toBe("bounce-SOL");
    expect(idea.actions[0].patch.exit).toBe("110"); // +10% = half the weekly loss
    expect(idea.actions[1]).toMatchObject({ kind: "alert", op: "below" });
  });

  it("caps breakout leverage so liquidation sits beyond the stop", () => {
    const [idea] = generateIdeas({ majors: [major({ price: 101.8, high24h: 102, low24h: 90, ch24h: 6, ch7d: 4 })] });
    expect(idea.id).toBe("breakout-SOL");
    const lev = Number(idea.actions[0].patch.leverage);
    const stop = 90 * 0.99;
    const liq = 101.8 * (1 - 1 / lev);
    expect(liq).toBeLessThan(stop);
  });

  it("folds many simultaneous breakouts into a broad-rally note", () => {
    const syms = ["SOL", "ETH", "JUP", "PYTH"];
    const majors = syms.map((symbol, i) => major({ symbol, price: 101.8, high24h: 102, low24h: 95, ch24h: 5 + i, ch7d: 3 }));
    const out = ids(generateIdeas({ majors }));
    expect(out.filter((id) => id.startsWith("breakout-"))).toHaveLength(2);
    expect(out).toContain("broad-rally");
  });

  it("ignores investor-portfolio categories as niches", () => {
    const out = ids(generateIdeas({ niches: [{ id: "x", name: "Big Fund Portfolio", mcap: 5e9, change24h: 20, top: [], icons: [] }] }));
    expect(out).toEqual([]);
  });

  it("warns on extended and crashing assets", () => {
    const out = ids(generateIdeas({ majors: [major({ symbol: "BONK", ch24h: 18 }), major({ symbol: "WIF", ch24h: -14 })] }));
    expect(out).toContain("hot-BONK");
    expect(out).toContain("knife-WIF");
  });

  it("surfaces sector rotation from niches", () => {
    const niches = [
      { id: "ai", name: "AI", mcap: 5e9, change24h: 9, top: ["a", "b"], icons: [] },
      { id: "dog", name: "Dogs", mcap: 2e9, change24h: -7, top: [], icons: [] },
      { id: "tiny", name: "Tiny", mcap: 1e6, change24h: 50, top: [], icons: [] },
    ];
    const out = ids(generateIdeas({ niches }));
    expect(out).toContain("niche-up-ai");
    expect(out).toContain("niche-down-dog");
    expect(out).not.toContain("niche-up-tiny");
  });

  it("picks clean Solana momentum and flags risky hype", () => {
    const risky = token({ mint: "M2", symbol: "RUG", verified: false, stats: { priceChange: 40, buyVolume: 1, sellVolume: 1 }, audit: { mintAuthorityDisabled: false, topHoldersPercentage: 80 } });
    const out = ids(generateIdeas({ trending: [token(), risky] }));
    expect(out).toContain("sol-mom-M1");
    expect(out).toContain("sol-risk-M2");
    expect(out).not.toContain("sol-mom-M2");
  });

  it("reads the portfolio: concentration, dry powder and big movers", () => {
    const portfolio = {
      total: 1000,
      assets: [
        { id: "a", symbol: "SOL", value: 600, change24h: 25, chain: "solana", verified: true, liveSymbol: "SOL", price: 100 },
        { id: "b", symbol: "USDC", value: 400, change24h: 0, chain: "solana", verified: true },
      ],
    };
    const out = ids(generateIdeas({ fng: fng(15), portfolio }));
    expect(out).toContain("pf-dry-powder");
    expect(out).toContain("pf-winner-a");
    const concentrated = ids(generateIdeas({ portfolio: { total: 1000, assets: [{ id: "a", symbol: "JUP", value: 900, chain: "solana", verified: true }] } }));
    expect(concentrated).toContain("pf-concentration");
  });

  it("is safe with no data", () => {
    expect(generateIdeas({})).toEqual([]);
  });
});

describe("helpers", () => {
  it("safeLeverage and assessToken", () => {
    expect(safeLeverage(100, 90, 5)).toBe(5);
    expect(safeLeverage(100, 70, 5)).toBe(2);
    const a = assessToken(token());
    expect(a.flags).toEqual([]);
    expect(a.ratio).toBeCloseTo(1.5);
  });
});
