// Pure trading math. Every function accepts strings or numbers and never throws.

export const num = (v) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const n = parseFloat(String(v ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Percent change from `from` to `to`. Returns 0 when `from` is 0. */
export function pctChange(from, to) {
  const a = num(from);
  const b = num(to);
  if (!a) return 0;
  return ((b - a) / a) * 100;
}

/**
 * 24h change in USD over a set of holdings, or null when it isn't known for
 * any of them. Worthless tokens are skipped: price services report dead ones
 * as −100%, which has no finite value a day ago to compare with.
 */
export function dayChange(holdings) {
  let sum = null;
  for (const h of holdings) {
    if (!(h.value > 0) || !Number.isFinite(h.change24h) || h.change24h <= -100) continue;
    sum = (sum ?? 0) + (h.value * h.change24h) / (100 + h.change24h);
  }
  return sum;
}

export const priceFromPct = (entry, pct) => num(entry) * (1 + num(pct) / 100);

/** Number of decimals that keeps ~5 significant digits for a price. */
export function priceDecimals(price) {
  const p = Math.abs(num(price));
  if (!p) return 2;
  if (p >= 1000) return 2;
  if (p >= 1) return 4;
  return Math.min(12, Math.ceil(-Math.log10(p)) + 4);
}

/** Round and strip trailing zeros, returned as a plain numeric string. */
export function toNumStr(v, decimals = 8) {
  const n = num(v);
  return String(Number(n.toFixed(Math.max(0, Math.min(20, decimals)))));
}

/** A sensible arrow-key step for a value: ~1% of its magnitude. */
export function autoStep(value) {
  const v = Math.abs(num(value));
  if (!v) return 1;
  return Math.pow(10, Math.floor(Math.log10(v)) - 2);
}

export const decimalsOf = (step) => {
  const s = String(step);
  if (s.includes("e-")) return Number(s.split("e-")[1]);
  return s.includes(".") ? s.split(".")[1].length : 0;
};

/* ------------------------------------------------------------------ spot */

/** Spot trade. `feePct` is a round-trip fee charged on the amount invested. */
export function spotTrade({ invest, entry, exit, feePct = 0 }) {
  const inv = num(invest);
  const en = num(entry);
  const ex = num(exit);
  const tokens = en > 0 ? inv / en : 0;
  const exitValue = tokens * ex;
  const gross = ex ? exitValue - inv : 0;
  const fees = (inv * num(feePct)) / 100;
  const pnl = gross - fees;
  const roi = inv ? (pnl / inv) * 100 : 0;
  const breakEven = tokens ? (inv + fees) / tokens : 0;
  return {
    tokens,
    exitValue,
    gross,
    fees,
    pnl,
    roi: Math.max(-100, roi),
    equity: inv + pnl,
    breakEven,
    move: pctChange(en, ex),
  };
}

/** Compound `pct` per trade over `trades` trades. Series is capped to ~400 points. */
export function compound(invest, pct, trades) {
  const inv = num(invest);
  const r = 1 + num(pct) / 100;
  const n = Math.max(0, Math.min(10000, Math.floor(num(trades))));
  const final = inv * Math.pow(r, n);
  const every = Math.max(1, Math.ceil(n / 400));
  const series = [];
  for (let i = 0; i <= n; i += every) series.push({ x: i, y: inv * Math.pow(r, i) });
  if (series.length && series[series.length - 1].x !== n) series.push({ x: n, y: final });
  return { final, profit: final - inv, multiple: inv ? final / inv : 0, series };
}

/* -------------------------------------------------------------- leverage */

export function liquidationPrice(entry, leverage, side = "long", mmrPct = 0) {
  const en = num(entry);
  const lev = num(leverage);
  if (!en || !lev) return 0;
  const m = num(mmrPct) / 100;
  const p = side === "short" ? en * (1 + 1 / lev - m) : en * (1 - 1 / lev + m);
  return Math.max(0, p);
}

/**
 * Perpetual/leverage trade.
 * - `feePct`: round-trip fee as % of position size (notional)
 * - `fundingPct`: funding % of notional per hour, paid for `hours`
 * - `mmrPct`: maintenance margin rate used for the liquidation estimate
 */
export function leverageTrade({
  collateral,
  entry,
  exit,
  leverage,
  side = "long",
  feePct = 0,
  fundingPct = 0,
  hours = 0,
  mmrPct = 0,
}) {
  const col = num(collateral);
  const en = num(entry);
  const ex = num(exit);
  const lev = num(leverage);
  const dir = side === "short" ? -1 : 1;
  const size = col * lev;
  const qty = en > 0 ? size / en : 0;
  const gross = en > 0 && ex ? qty * (ex - en) * dir : 0;
  const fees = (size * num(feePct)) / 100;
  const funding = ((size * num(fundingPct)) / 100) * num(hours);
  const liq = liquidationPrice(en, lev, side, mmrPct);
  const liquidated = !!ex && liq > 0 && (side === "short" ? ex >= liq : ex <= liq);
  let pnl = gross - fees - funding;
  if (liquidated || pnl < -col) pnl = -col;
  const costs = fees + funding;
  return {
    size,
    qty,
    gross,
    fees,
    funding,
    pnl,
    roi: col ? (pnl / col) * 100 : 0,
    equity: col + pnl,
    liq,
    liqLong: liquidationPrice(en, lev, "long", mmrPct),
    liqShort: liquidationPrice(en, lev, "short", mmrPct),
    liqDistance: pctChange(en, liq),
    liquidated,
    breakEven: qty ? en + (dir * costs) / qty : 0,
    move: pctChange(en, ex),
  };
}

/* ----------------------------------------------------------------- tools */

export function positionSize({ account, riskPct, entry, stop, target, leverage = 1 }) {
  const acc = num(account);
  const en = num(entry);
  const st = num(stop);
  const tg = num(target);
  const riskAmount = (acc * num(riskPct)) / 100;
  const perUnit = Math.abs(en - st);
  const qty = perUnit && en ? riskAmount / perUnit : 0;
  const size = qty * en;
  const reward = tg ? qty * Math.abs(tg - en) : 0;
  const lev = Math.max(1, num(leverage));
  return {
    riskAmount,
    qty,
    size,
    side: st && st > en ? "short" : "long",
    margin: size / lev,
    leverageNeeded: acc ? size / acc : 0,
    stopPct: pctChange(en, st),
    targetPct: pctChange(en, tg),
    reward,
    rr: riskAmount && reward ? reward / riskAmount : 0,
  };
}

/** Dollar-cost average over a list of { price, amount } buys (amount in USD). */
export function dcaAverage(buys) {
  let usd = 0;
  let qty = 0;
  for (const b of buys) {
    const p = num(b.price);
    const a = num(b.amount);
    if (p > 0 && a > 0) {
      usd += a;
      qty += a / p;
    }
  }
  return { usd, qty, avg: qty ? usd / qty : 0 };
}

/**
 * DCA ladder: split `invest` into `orders` buys, each `stepPct` below the
 * previous (linear from `entry`), sized by `scale` (1 = equal, 1.5 = each
 * order 1.5x the last). Every row carries cumulative totals and the P&L at
 * `exit` if the ladder fills down to that row. `feePct` is round trip.
 */
export function dcaLadder({ invest, entry, exit, orders, stepPct, scale = 1, feePct = 0 }) {
  const inv = num(invest);
  const en = num(entry);
  const ex = num(exit);
  const n = Math.max(1, Math.min(50, Math.floor(num(orders)) || 1));
  const step = num(stepPct) / 100;
  const k = num(scale) > 0 ? num(scale) : 1;
  const weights = Array.from({ length: n }, (_, i) => Math.pow(k, i));
  const wSum = weights.reduce((a, b) => a + b, 0);
  const rows = [];
  let cumUsd = 0;
  let cumQty = 0;
  for (let i = 0; i < n; i++) {
    const price = en * (1 - step * i);
    if (price <= 0) break;
    const amount = (inv * weights[i]) / wSum;
    const qty = amount / price;
    cumUsd += amount;
    cumQty += qty;
    const fees = (cumUsd * num(feePct)) / 100;
    const pnl = ex ? cumQty * ex - cumUsd - fees : 0;
    rows.push({
      i: i + 1,
      price,
      drop: -step * i * 100,
      amount,
      qty,
      cumUsd,
      cumQty,
      avg: cumUsd / cumQty,
      pnl,
      roi: cumUsd ? (pnl / cumUsd) * 100 : 0,
    });
  }
  const last = rows[rows.length - 1] || { cumUsd: 0, cumQty: 0, avg: 0, pnl: 0, roi: 0 };
  const lump = spotTrade({ invest: last.cumUsd, entry: en, exit: ex, feePct });
  return {
    rows,
    avg: last.avg,
    qty: last.cumQty,
    invested: last.cumUsd,
    pnl: last.pnl,
    roi: last.roi,
    lowest: rows.length ? rows[rows.length - 1].price : 0,
    breakEven: last.cumQty ? (last.cumUsd * (1 + num(feePct) / 100)) / last.cumQty : 0,
    lumpPnl: lump.pnl,
    edge: last.pnl - lump.pnl,
  };
}

export const SCENARIO_MOVES = [-50, -25, -10, -5, -2, 2, 5, 10, 25, 50, 100];
