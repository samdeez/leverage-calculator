import { describe, expect, it } from "vitest";
import { dreamPlans, exitProbability, oneIn, planFor, reachProbability, realism, requiredReturns, skilledWinRate } from "./dream";

describe("requiredReturns", () => {
  it("computes compounded per-trade and per-day returns", () => {
    const r = requiredReturns({ start: 1000, target: 1e6, trades: 100, days: 365 });
    expect(r.multiple).toBe(1000);
    expect(Math.pow(1 + r.perTrade, 100)).toBeCloseTo(1000, 6);
    expect(Math.pow(1 + r.perDay, 365)).toBeCloseTo(1000, 6);
    expect(r.noEdgeCeiling).toBeCloseTo(0.001);
  });
});

describe("reachProbability", () => {
  it("is p^k for an all-wins-needed plan with wipe-out losses", () => {
    const r = reachProbability({ W: 1, Lo: 1, pWin: 0.5, trades: 10, multiple: 8 });
    expect(r.reach).toBeCloseTo(0.125); // 3 straight doublings
    expect(r.reach + r.bust + r.alive).toBeCloseTo(1);
  });
  it("lets later wins recover earlier losses", () => {
    const r = reachProbability({ W: 0.5, Lo: 0.2, pWin: 0.6, trades: 50, multiple: 2 });
    expect(r.reach).toBeGreaterThan(0.6 ** 2);
  });
  it("respects the fair-game ceiling: with zero edge and fees, P ≤ 1/M", () => {
    for (const L of [1, 5, 20]) {
      for (const rr of [1, 2, 3]) {
        for (const k of [1, 5, 20, 100]) {
          const p = planFor({ L, rr, k, multiple: 1000, trades: 100, edge: 0, feePct: 0 });
          expect(p.reach).toBeLessThanOrEqual(1 / 1000 + 1e-9);
        }
      }
    }
  });
});

describe("planFor / dreamPlans", () => {
  it("caps the stop at liquidation and marks it as a wipe-out", () => {
    const p = planFor({ L: 50, rr: 1, k: 10, multiple: 1000, trades: 100, edge: 0, feePct: 0 });
    expect(p.liquidationStop).toBe(true);
    expect(p.Lo).toBe(1);
  });
  it("edge improves the odds and fees reduce them", () => {
    const base = { start: 1000, target: 1e6, days: 365, trades: 100 };
    const bestOf = (r) => Math.max(...r.leverage.map((x) => x.reach), ...r.spot.map((x) => x.reach));
    const none = bestOf(dreamPlans({ ...base, edge: 0, feePct: 0 }));
    const skill = bestOf(dreamPlans({ ...base, edge: 5, feePct: 0 }));
    const fees = bestOf(dreamPlans({ ...base, edge: 0, feePct: 0.3 }));
    expect(skill).toBeGreaterThan(none);
    expect(fees).toBeLessThan(none);
  });
  it("returns spot plans per risk:reward and a plan per leverage", () => {
    const r = dreamPlans({ start: 1000, target: 1e6, days: 180, trades: 60, edge: 3 });
    expect(r.spot).toHaveLength(3);
    expect(r.leverage.map((p) => p.L)).toEqual([2, 3, 5, 10, 20, 50, 100]);
    expect(r.streak.k).toBe(60);
  });
});

describe("time limit", () => {
  it("a 1000x move can't happen in a few days of 4% volatility", () => {
    const moon = planFor({ L: 1, rr: 1, k: 1, multiple: 1000, trades: 100, edge: 0, feePct: 0, vol: 0.04, daysPerTrade: 3.65 });
    expect(moon.pExit).toBeLessThan(1e-6);
    expect(moon.reach).toBeLessThan(1e-9);
  });
  it("best plans use the trade budget once time matters, and stay under the fair-game ceiling", () => {
    const r = dreamPlans({ start: 1000, target: 1e6, days: 365, trades: 100, edge: 0, feePct: 0, dailyVolPct: 4 });
    const all = [...r.spot, ...r.leverage];
    const best = all.reduce((b, p) => (p.reach > b.reach ? p : b));
    expect(best.k).toBeGreaterThan(1);
    for (const p of all) expect(p.reach).toBeLessThanOrEqual(1 / 1000 + 1e-9);
  });
  it("exitProbability is 1 without volatility and grows with time", () => {
    expect(exitProbability(0.1, 0.1, 0, 1)).toBe(1);
    expect(exitProbability(0.1, 0.1, 0.04, 1)).toBeLessThan(exitProbability(0.1, 0.1, 0.04, 10));
  });
});

describe("helpers", () => {
  it("skill edge is full at coin-flip odds and small for long shots", () => {
    expect(skilledWinRate(0.5, 5)).toBeCloseTo(0.55);
    expect(skilledWinRate(0.001, 5)).toBeLessThan(0.0013);
  });
  it("realism and oneIn", () => {
    expect(realism(0.04, { days: 1, trades: 1, dailyVolPct: 4 }).label).toBe("routine");
    expect(realism(0.5, { days: 1, trades: 1, dailyVolPct: 4 }).label).toBe("unrealistic");
    expect(oneIn(0.001)).toBe("1 in 1.0k");
    expect(oneIn(0.75)).toBe("75%");
    expect(oneIn(1e-20)).toBe("1 in 1.0×10^20");
  });
});
