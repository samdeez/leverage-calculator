import { describe, expect, it } from "vitest";
import { bestPlan, dreamPlans, edgeNeeded, exitProbability, milestones, monthsToTarget, oneIn, playMany, planFor, reachProbability, realism, requiredReturns, skilledWinRate } from "./dream";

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
    expect(r.spot).toHaveLength(4);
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

describe("refinements", () => {
  const base = { start: 1000, target: 1e6, days: 365, trades: 100, dailyVolPct: 4, feePct: 0 };
  const top = (r) => [...r.spot, ...r.leverage].reduce((b, p) => (p.reach > b.reach ? p : b));

  it("the fair-game ceiling holds for partial stakes and split bankrolls", () => {
    for (const stake of [10, 25, 50, 100]) {
      for (const attempts of [1, 4, 10]) {
        const r = dreamPlans({ ...base, stake, attempts });
        for (const p of [...r.spot, ...r.leverage]) expect(p.reach).toBeLessThanOrEqual(1 / 1000 + 1e-9);
      }
    }
  });
  it("a liquidation only costs the stake", () => {
    const p = planFor({ L: 50, rr: 1, k: 10, multiple: 1000, trades: 100, edge: 0, feePct: 0, stake: 25 });
    expect(p.liquidationStop).toBe(true);
    expect(p.Lo).toBeCloseTo(0.25);
  });
  it("respects the bust limit and the leverage cap", () => {
    const r = dreamPlans({ ...base, edge: 5, maxBustPct: 50, maxLeverage: 10 });
    for (const p of [...r.spot, ...r.leverage]) expect(p.bust).toBeLessThanOrEqual(0.5);
    expect(Math.max(...r.leverage.map((p) => p.L))).toBeLessThanOrEqual(10);
    expect(bestPlan({ L: 100, multiple: 1000, trades: 5, edge: 0, feePct: 0, maxBust: 0.01, vol: 0.04, daysPerTrade: 1 })?.bust ?? 0).toBeLessThanOrEqual(0.01);
  });
  it("funding makes leverage plans harder and leaves spot alone", () => {
    const free = dreamPlans(base);
    const paid = dreamPlans({ ...base, fundingPct: 0.01 });
    expect(top(paid).reach).toBeLessThan(top(free).reach);
    expect(paid.spot[0].reach).toBeCloseTo(free.spot[0].reach, 12);
  });
  it("milestones get harder up to the plan's own odds", () => {
    const r = dreamPlans({ ...base, edge: 5 });
    const plan = top(r);
    const m = milestones(plan, r.ctx, 1e6);
    expect(m.map((x) => x.value)).toEqual([2000, 10000, 100000, 1e6]);
    for (let i = 1; i < m.length; i++) expect(m[i].reach).toBeLessThanOrEqual(m[i - 1].reach);
    expect(m.at(-1).reach).toBeCloseTo(plan.reach, 9);
  });
  it("edgeNeeded finds the edge that gives the asked odds", () => {
    const r = dreamPlans({ ...base, edge: 5 });
    const plan = top(r);
    const edge = edgeNeeded(plan, r.ctx, 0.1);
    expect(planFor({ ...plan, stake: 100, ...r.ctx, edge }).reach).toBeCloseTo(0.1, 2);
  });
  it("simulated outcomes agree with the exact odds", () => {
    let seed = 7;
    const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    const r = dreamPlans({ ...base, target: 10000, edge: 5 });
    const plan = top(r);
    const sim = playMany(plan, r.ctx, 4000, random);
    expect(sim.reach + sim.bust + sim.alive).toBe(4000);
    expect(sim.reach / 4000).toBeCloseTo(plan.reach, 1);
  });
  it("monthsToTarget compounds deposits", () => {
    expect(monthsToTarget({ start: 0, target: 1200, monthly: 100, annualPct: 0 })).toBe(12);
    expect(monthsToTarget({ start: 1000, target: 2000, monthly: 0, annualPct: 100 })).toBe(12);
    expect(monthsToTarget({ start: 1, target: 1e6, monthly: 0, annualPct: 1 })).toBe(null);
  });
});
