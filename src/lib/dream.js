// "$1M Dream": turn start → target in a trade budget into concrete spot and
// leverage plans, with exact odds.
//
// Model. Each trade aims for a take-profit at +a (price move) with a stop at
// −b. For a price with no drift, the chance of touching +a before −b is
// b / (a + b); a trader's skill raises that win rate (see skilledWinRate). A
// win multiplies the balance by (1 + W), a loss by (1 − Lo), where both include
// leverage, costs and how much of the balance goes into each trade. A loss at
// or beyond the liquidation distance costs the whole stake. The chance of
// reaching the target within N trades is computed exactly by dynamic
// programming over (trades, wins).
//
// Fact behind the numbers: with zero edge, no strategy can reach a multiple M
// with probability above 1/M (a fair game can't be beaten by bet sizing).
import { clamp, num } from "./math";

export const LEVERAGES = [2, 3, 5, 10, 20, 50, 100];
export const RISK_REWARDS = [1, 2, 3, 5];
export const MAX_TRADES = 1000;
export const MAX_ATTEMPTS = 20;

/**
 * Win rate with skill. `edge` is percentage points added at coin-flip odds,
 * scaled by 4p(1 − p) so it shrinks for long shots: skill can't turn a 0.1%
 * moonshot into 5%. No floor: flooring tiny odds would break fair-game math.
 */
export function skilledWinRate(p0, edge) {
  return clamp(p0 + (num(edge) / 100) * 4 * p0 * (1 - p0), 0, 0.99);
}

/** Compounded return needed per trade and per day to turn start into target. */
export function requiredReturns({ start, target, trades, days }) {
  const m = num(target) / Math.max(1e-9, num(start));
  const n = Math.max(1, Math.floor(num(trades)));
  const d = Math.max(1, num(days));
  return {
    multiple: m,
    perTrade: Math.pow(m, 1 / n) - 1,
    perDay: Math.pow(m, 1 / d) - 1,
    noEdgeCeiling: m > 1 ? 1 / m : 1,
  };
}

/**
 * Exact probability of reaching the target multiple within `trades` trades.
 * Win: equity × (1 + W). Loss: equity × (1 − Lo); Lo ≥ 1 is a wipe-out.
 * Equity below `bustFrac` of the start also counts as bust.
 * Returns { reach, bust, alive, reachAt, bustAt } where reachAt[i] / bustAt[i]
 * are the cumulative probabilities after i trades.
 */
export function reachProbability({ W, Lo, pWin, trades, multiple, bustFrac = 0.05 }) {
  const n = Math.max(1, Math.floor(trades));
  const T = Math.log(multiple);
  if (T <= 0) return { reach: 1, bust: 0, alive: 0, reachAt: new Float64Array(n + 1).fill(1), bustAt: new Float64Array(n + 1) };
  const reachAt = new Float64Array(n + 1);
  const bustAt = new Float64Array(n + 1);
  const u = Math.log(1 + W);
  const wipe = Lo >= 1;
  if (wipe) {
    // Any loss ends it, so the target needs `need` straight wins: exactly p^need.
    const need = Math.ceil(T / u - 1e-9);
    const p = clamp(pWin, 0, 1);
    for (let i = 0; i <= n; i++) {
      reachAt[i] = i >= need ? Math.pow(p, need) : 0;
      bustAt[i] = 1 - Math.pow(p, Math.min(i, need));
    }
    return { reach: reachAt[n], bust: bustAt[n], alive: Math.max(0, 1 - reachAt[n] - bustAt[n]), reachAt, bustAt };
  }
  const d = wipe ? -Infinity : Math.log(1 - Lo);
  const bustLog = Math.log(bustFrac);
  const p = clamp(pWin, 0, 1);
  const q = 1 - p;
  // Log-equity after `w` wins and `l` losses (no 0 × −∞ when a loss is a wipe-out).
  const logEq = (w, l) => w * u + (l ? l * d : 0);
  let cur = new Float64Array(n + 2);
  let next = new Float64Array(n + 2);
  cur[0] = 1;
  let reach = 0;
  let bust = 0;
  // Only a narrow band of win counts is ever alive (above bust, below target),
  // so track it instead of scanning every w: O(trades × band), not O(trades²).
  let lo = 0;
  let hi = 0;
  for (let step = 0; step < n && lo <= hi; step++) {
    let nlo = Infinity;
    let nhi = -1;
    for (let w = lo; w <= hi; w++) {
      const pr = cur[w];
      cur[w] = 0;
      if (pr < 1e-300) continue;
      // Win → w + 1 wins after step + 1 trades.
      if (logEq(w + 1, step - w) >= T - 1e-12) reach += pr * p;
      else {
        next[w + 1] += pr * p;
        if (w + 1 < nlo) nlo = w + 1;
        if (w + 1 > nhi) nhi = w + 1;
      }
      // Loss → same wins, one more loss.
      if (logEq(w, step + 1 - w) <= bustLog) bust += pr * q;
      else {
        next[w] += pr * q;
        if (w < nlo) nlo = w;
        if (w > nhi) nhi = w;
      }
    }
    [cur, next] = [next, cur];
    lo = nlo;
    hi = nhi;
    reachAt[step + 1] = reach;
    bustAt[step + 1] = bust;
  }
  // Once nothing is alive the totals are final.
  for (let i = 1; i <= n; i++) {
    if (reachAt[i] < reachAt[i - 1]) reachAt[i] = reachAt[i - 1];
    if (bustAt[i] < bustAt[i - 1]) bustAt[i] = bustAt[i - 1];
  }
  const alive = Math.max(0, 1 - reach - bust);
  return { reach, bust, alive, reachAt, bustAt };
}

/** Standard normal CDF (Abramowitz–Stegun 7.1.26). */
export function normCdf(x) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/**
 * Win / loss chances for one trade inside its time window, for a price with
 * daily volatility `vol` over `days`. Without a time limit the win chance is
 * p0 (= b / (a + b) plus edge). With one, a side can only be hit if the price
 * gets there in time: reflection principle P(max ≥ x) = 2(1 − Φ(x / σ√t)).
 * Each outcome is capped by its reachability; the rest times out ~flat.
 * Returns { pExit, pWinGivenExit }.
 */
export function timedOutcome(a, b, p0, vol, days) {
  if (!(vol > 0) || !(days > 0)) return { pExit: 1, pWinGivenExit: p0 };
  const s = vol * Math.sqrt(days);
  const up = clamp(2 * (1 - normCdf(Math.log(1 + a) / s)), 0, 1);
  const down = b >= 1 ? 0 : clamp(2 * (1 - normCdf(-Math.log(1 - b) / s)), 0, 1);
  const anyExit = 1 - (1 - up) * (1 - down);
  const win = Math.min(p0 * anyExit, up);
  const loss = Math.min((1 - p0) * anyExit, down);
  const pExit = win + loss;
  return { pExit, pWinGivenExit: pExit > 0 ? win / pExit : p0 };
}

/** Chance a trade resolves (either side) within its window. */
export function exitProbability(a, b, vol, days) {
  return timedOutcome(a, b, b / (a + b), vol, days).pExit;
}

/** Binomial pmf for i = 0..n (log space, stable for large n). */
function binomialPmf(n, p) {
  const out = new Float64Array(n + 1);
  if (p >= 1) {
    out[n] = 1;
    return out;
  }
  if (p <= 0) {
    out[0] = 1;
    return out;
  }
  const lf = new Float64Array(n + 1);
  for (let i = 1; i <= n; i++) lf[i] = lf[i - 1] + Math.log(i);
  const lp = Math.log(p);
  const lq = Math.log(1 - p);
  for (let i = 0; i <= n; i++) out[i] = Math.exp(lf[n] - lf[i] - lf[n - i] + i * lp + (n - i) * lq);
  return out;
}

/** Candidate "wins needed" counts: the plan sizes each win so k wins reach the target. */
function winCounts(trades) {
  const out = [];
  for (let k = 1; k <= trades; k = k < 5 ? k + 1 : Math.ceil(k * 1.35)) out.push(k);
  if (out[out.length - 1] !== trades) out.push(trades);
  return out;
}

/** Cost of one trade as a share of the money put into it: fees, plus funding while a leveraged trade is open. */
const tradeCost = ({ L, feePct, fundingPct = 0, daysPerTrade = 0 }) =>
  (num(feePct) / 100) * L + (L > 1 ? (num(fundingPct) / 100) * daysPerTrade * 24 * L : 0);

/**
 * Odds of a fixed trade recipe reaching `multiple` within `trades` trades.
 * Separate from sizing so the same plan can be re-scored for milestones or a
 * different edge.
 */
export function oddsFor(r, { multiple, trades, edge = 0, vol = 0, daysPerTrade = 0 }) {
  const p0 = skilledWinRate(r.b / (r.a + r.b), edge);
  // Trades that neither hit target nor stop in their window time out ~flat
  // and use up the budget: weight the outcome by how many trades resolve.
  const { pExit, pWinGivenExit: pWin } = timedOutcome(r.a, r.b, p0, vol, daysPerTrade);
  const dp = reachProbability({ W: r.W, Lo: r.Lo, pWin, trades, multiple });
  let { reach, bust } = dp;
  if (pExit < 1) {
    const pmf = binomialPmf(dp.reachAt.length - 1, pExit);
    reach = 0;
    bust = 0;
    for (let i = 0; i < pmf.length; i++) {
      reach += pmf[i] * dp.reachAt[i];
      bust += pmf[i] * dp.bustAt[i];
    }
  }
  return { pWin, pExit, reach, bust, alive: Math.max(0, 1 - reach - bust) };
}

/**
 * One plan: leverage L, risk:reward rr, sized so `k` winning trades reach
 * the target, putting `stake`% of the balance into each trade. A liquidation
 * costs the stake, so only an all-in plan can be wiped out by one.
 */
export function planFor({ L, rr, k, multiple, trades, edge, feePct, fundingPct = 0, stake = 100, mmrPct = 0.5, vol = 0, daysPerTrade = 0 }) {
  const f = clamp(num(stake) / 100, 0.01, 1);
  const cost = tradeCost({ L, feePct, fundingPct, daysPerTrade });
  const W = Math.pow(multiple, 1 / k) - 1; // balance gain per win, after costs
  const a = (W / f + cost) / L; // price move needed per win
  const liqDist = L > 1 ? Math.max(0.001, 1 / L - num(mmrPct) / 100) : 0.95;
  const liquidationStop = a / rr >= liqDist;
  const b = liquidationStop ? liqDist : a / rr;
  const Lo = f * (liquidationStop && L > 1 ? 1 : Math.min(1, L * b + cost));
  const recipe = { L, rr, k, W, a, b, Lo, stake: f, liquidationStop, liqDist };
  return { ...recipe, ...oddsFor(recipe, { multiple, trades, edge, vol, daysPerTrade }) };
}

/**
 * Best plan for a leverage level: highest odds among those whose bust risk is
 * within `maxBust`. With `attempts` > 1 the money and trades are split into
 * that many independent tries, and one success is enough.
 */
export function bestPlan({ L, rrs = RISK_REWARDS, attempts = 1, maxBust = 1, ...ctx }) {
  let best = null;
  for (const rr of rrs) {
    for (const k of winCounts(ctx.trades)) {
      const p = planFor({ L, rr, k, ...ctx });
      const plan = { ...p, reachOnce: p.reach, reach: 1 - Math.pow(1 - p.reach, attempts), bust: Math.pow(p.bust, attempts) };
      // 1 − (1 − p)^n loses tiny p to rounding; n·p is exact there.
      if (p.reach < 1e-9) plan.reach = p.reach * attempts;
      if (plan.bust <= maxBust + 1e-12 && (!best || plan.reach > best.reach)) best = plan;
    }
  }
  return best;
}

/** How big a plan's per-trade move is versus normal volatility in the time available. */
export function realism(a, { days, trades, dailyVolPct }) {
  const t = Math.max(1 / 24, num(days) / Math.max(1, num(trades))); // days per trade
  const typical = (num(dailyVolPct) / 100) * Math.sqrt(t);
  const sigmas = typical ? a / typical : Infinity;
  const label = sigmas <= 1 ? "routine" : sigmas <= 2 ? "plausible" : sigmas <= 3 ? "stretch" : "unrealistic";
  return { daysPerTrade: t, typical, sigmas, label };
}

/** The per-attempt setup every plan is scored with. */
export function planContext({ start, target, days, trades, edge = 0, feePct = 0.1, fundingPct = 0, dailyVolPct = 4, stake = 100, attempts = 1 }) {
  const total = clamp(Math.floor(num(trades)) || 1, 1, MAX_TRADES);
  const n = clamp(Math.floor(num(attempts)) || 1, 1, Math.min(MAX_ATTEMPTS, total));
  return {
    attempts: n,
    startEach: num(start) / n,
    multiple: (num(target) / num(start)) * n,
    trades: Math.max(1, Math.floor(total / n)),
    daysPerTrade: Math.max(1 / 24, num(days) / total),
    vol: num(dailyVolPct) / 100,
    edge: num(edge),
    feePct,
    fundingPct,
    stake,
  };
}

/** Spot plans per risk:reward, and the best plan per leverage up to `maxLeverage`. */
export function dreamPlans(inputs) {
  const { maxLeverage = 100, maxBustPct = 100 } = inputs;
  const req = requiredReturns(inputs);
  const { startEach, ...ctx } = planContext(inputs);
  const maxBust = num(maxBustPct) / 100;
  const decorate = (p, mode) => p && { ...p, mode, realism: realism(p.a, { days: ctx.daysPerTrade, trades: 1, dailyVolPct: inputs.dailyVolPct ?? 4 }) };
  const levels = LEVERAGES.filter((L) => L <= num(maxLeverage));
  const spot = RISK_REWARDS.map((rr) => decorate(bestPlan({ L: 1, rrs: [rr], maxBust, ...ctx }), "spot")).filter(Boolean);
  const leverage = levels.map((L) => decorate(bestPlan({ L, maxBust, ...ctx }), "leverage")).filter(Boolean);
  // The "perfect streak": every trade must win, sized for exactly that many wins.
  const streak = planFor({ L: 1, rr: 1, k: ctx.trades, ...ctx });
  return { req, ctx: { ...ctx, startEach }, spot, leverage, streak, hidden: RISK_REWARDS.length + levels.length - spot.length - leverage.length };
}

/* ----------------------------------------------------- one plan, in depth */

const combined = (p, attempts) => (p < 1e-9 ? p * attempts : 1 - Math.pow(1 - p, attempts));

/** Chance the same plan at least touches smaller amounts on the way: [{ value, reach }]. */
export function milestones(plan, ctx, target) {
  const goal = num(target);
  const values = [];
  for (let v = Math.pow(10, Math.floor(Math.log10(ctx.startEach)) + 1); v < goal * 0.999; v *= 10) if (v > ctx.startEach * 1.5) values.push(v);
  return [2 * ctx.startEach, ...values.filter((v) => v > 2.5 * ctx.startEach), goal].map((value) => ({
    value,
    reach: combined(oddsFor(plan, { ...ctx, multiple: value / ctx.startEach }).reach, ctx.attempts),
  }));
}

/** Odds of this plan for a range of edges: [{ x: edge, y: odds }]. */
export const edgeCurve = (plan, ctx, max = 20) =>
  Array.from({ length: max + 1 }, (_, edge) => ({ x: edge, y: combined(oddsFor(plan, { ...ctx, edge }).reach, ctx.attempts) }));

/** Smallest edge that gives this plan at least `odds`, or null if 30 points isn't enough. */
export function edgeNeeded(plan, ctx, odds) {
  const at = (edge) => combined(oddsFor(plan, { ...ctx, edge }).reach, ctx.attempts);
  if (at(30) < odds) return null;
  let lo = -20;
  let hi = 30;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (at(mid) >= odds) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** Play one attempt at random. Returns { path: [{ x: trade, y: balance }], result: "reach" | "bust" | "alive" }. */
export function playOnce(plan, ctx, random = Math.random) {
  const goal = ctx.startEach * ctx.multiple;
  let y = ctx.startEach;
  const path = [{ x: 0, y }];
  for (let x = 1; x <= ctx.trades; x++) {
    if (random() < plan.pExit) y *= random() < plan.pWin ? 1 + plan.W : 1 - plan.Lo;
    path.push({ x, y });
    if (y >= goal * (1 - 1e-9)) return { path, result: "reach" };
    if (y <= ctx.startEach * 0.05) return { path, result: "bust" };
  }
  return { path, result: "alive" };
}

/** Play the plan many times: outcome counts and the best and middle runs. */
export function playMany(plan, ctx, runs = 1000, random = Math.random) {
  const all = Array.from({ length: runs }, () => playOnce(plan, ctx, random));
  const peak = (r) => r.path.reduce((m, p) => Math.max(m, p.y), 0);
  const ranked = all.map((r) => ({ ...r, peak: peak(r) })).sort((a, b) => b.peak - a.peak);
  const count = (k) => all.filter((r) => r.result === k).length;
  return { runs, reach: count("reach"), bust: count("bust"), alive: count("alive"), best: ranked[0], typical: ranked[Math.floor(runs / 2)] };
}

/** Months to grow `start` to `target` adding `monthly` at `annualPct` a year (null past 100 years). */
export function monthsToTarget({ start, target, monthly, annualPct }) {
  const r = Math.pow(1 + num(annualPct) / 100, 1 / 12) - 1;
  let v = num(start);
  for (let m = 0; m <= 1200; m++) {
    if (v >= num(target)) return m;
    v = v * (1 + r) + num(monthly);
  }
  return null;
}

/** "1 in N" text for a probability. */
export function oneIn(p) {
  if (p <= 0) return "never";
  if (p >= 0.5) return `${(p * 100).toFixed(0)}%`;
  const n = 1 / p;
  if (n >= 1e15) {
    const e = Math.floor(Math.log10(n));
    return `1 in ${(n / 10 ** e).toFixed(1)}×10^${e}`;
  }
  const fmt = (v) => (v >= 1e12 ? `${(v / 1e12).toFixed(1)}T` : v >= 1e9 ? `${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}k` : v.toFixed(0));
  return `1 in ${fmt(n)}`;
}

/** Percent text that stays readable for tiny probabilities. */
export function probPct(p) {
  if (p <= 0) return "0%";
  if (p >= 0.01) return `${(p * 100).toFixed(p >= 0.1 ? 1 : 2)}%`;
  if (p < 1e-6) return "<0.0001%";
  return `${(p * 100).toPrecision(2)}%`;
}
