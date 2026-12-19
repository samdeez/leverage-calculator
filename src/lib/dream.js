// "$1M Dream": turn start → target in a trade budget into concrete spot and
// leverage plans, with exact odds.
//
// Model. Each trade aims for a take-profit at +a (price move) with a stop at
// −b. For a price with no drift, the chance of touching +a before −b is
// b / (a + b); a trader's skill is an `edge` added to that win rate. A win
// multiplies equity by (1 + W), a loss by (1 − Lo), where both include
// leverage and fees. A loss at or beyond the liquidation distance wipes the
// account. The chance of reaching the target within N trades is computed
// exactly by dynamic programming over (trades, wins).
//
// Fact behind the numbers: with zero edge, no strategy can reach a multiple M
// with probability above 1/M (a fair game can't be beaten by bet sizing).
import { clamp, num } from "./math";

export const LEVERAGES = [2, 3, 5, 10, 20, 50, 100];
export const RISK_REWARDS = [1, 2, 3];
export const MAX_TRADES = 1000;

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

/**
 * One plan: leverage L, risk:reward rr, sized so `k` winning trades reach
 * the target. Returns its trade recipe and odds.
 */
export function planFor({ L, rr, k, multiple, trades, edge, feePct, mmrPct = 0.5, vol = 0, daysPerTrade = 0 }) {
  const fee = (num(feePct) / 100) * L; // round-trip fee as a share of equity
  const W = Math.pow(multiple, 1 / k) - 1; // equity gain per win, after fees
  const a = (W + fee) / L; // price move needed per win
  const liqDist = L > 1 ? Math.max(0.001, 1 / L - num(mmrPct) / 100) : 0.95;
  let b = a / rr;
  const liquidationStop = b >= liqDist;
  if (liquidationStop) b = liqDist;
  const Lo = liquidationStop && L > 1 ? 1 : Math.min(0.99, L * b + fee);
  const p0 = skilledWinRate(b / (a + b), edge);
  // Trades that neither hit target nor stop in their window time out ~flat
  // and use up the budget: weight the outcome by how many trades resolve.
  const { pExit, pWinGivenExit: pWin } = timedOutcome(a, b, p0, vol, daysPerTrade);
  const dp = reachProbability({ W, Lo, pWin, trades, multiple });
  let reach = dp.reach;
  let bust = dp.bust;
  if (pExit < 1) {
    const pmf = binomialPmf(dp.reachAt.length - 1, pExit);
    reach = 0;
    bust = 0;
    for (let i = 0; i < pmf.length; i++) {
      reach += pmf[i] * dp.reachAt[i];
      bust += pmf[i] * dp.bustAt[i];
    }
  }
  return { L, rr, k, W, a, b, Lo, pWin, pExit, liquidationStop, liqDist, reach, bust, alive: Math.max(0, 1 - reach - bust) };
}

/** Best plan (highest odds) for a leverage level across risk:rewards and win counts. */
export function bestPlan({ L, multiple, trades, edge, feePct, vol = 0, daysPerTrade = 0 }) {
  let best = null;
  for (const rr of RISK_REWARDS) {
    for (const k of winCounts(trades)) {
      const plan = planFor({ L, rr, k, multiple, trades, edge, feePct, vol, daysPerTrade });
      if (!best || plan.reach > best.reach) best = plan;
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

/** Everything the tab shows. */
export function dreamPlans({ start, target, days, trades, edge = 0, feePct = 0.1, dailyVolPct = 4 }) {
  const req = requiredReturns({ start, target, trades, days });
  const n = clamp(Math.floor(num(trades)) || 1, 1, MAX_TRADES);
  const daysPerTrade = Math.max(1 / 24, num(days) / n);
  const base = { multiple: req.multiple, trades: n, edge, feePct, vol: num(dailyVolPct) / 100, daysPerTrade };
  const ctx = { days, trades: n, dailyVolPct };
  const decorate = (p) => ({ ...p, realism: realism(p.a, ctx) });
  const spot = RISK_REWARDS.map((rr) => {
    let best = null;
    for (const k of winCounts(n)) {
      const plan = planFor({ ...base, L: 1, rr, k });
      if (!best || plan.reach > best.reach) best = plan;
    }
    return decorate(best);
  });
  const leverage = LEVERAGES.map((L) => decorate(bestPlan({ ...base, L })));
  // The "perfect streak": every trade must win, sized for exactly n wins.
  const streak = decorate(planFor({ ...base, L: 1, rr: 1, k: n }));
  return { req, spot, leverage, streak };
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
