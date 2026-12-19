import { compound, dcaLadder, leverageTrade, spotTrade } from "../../lib/math";

export const DEFAULTS = {
  spot: {
    asset: "SOL",
    invest: "200",
    entry: "88",
    exit: "",
    pct: "",
    anchor: "exit",
    fee: "0",
    trades: "1",
    dcaOrders: "4",
    dcaStep: "5",
    dcaScale: "1",
  },
  leverage: {
    asset: "SOL",
    invest: "",
    entry: "",
    exit: "",
    pct: "",
    anchor: "exit",
    side: "long",
    leverage: "6",
    fee: "0.2",
    funding: "0.007",
    hours: "48",
    mmr: "0",
    trades: "1",
  },
};

/** Run the trade math for a calculator state, optionally at a different exit. */
export function runCalc(mode, s, exit = s.exit) {
  if (mode === "spot") {
    return spotTrade({ invest: s.invest, entry: s.entry, exit, feePct: s.fee });
  }
  return leverageTrade({
    collateral: s.invest,
    entry: s.entry,
    exit,
    leverage: s.leverage,
    side: s.side,
    feePct: s.fee,
    fundingPct: s.funding,
    hours: s.hours,
    mmrPct: s.mmr,
  });
}

/**
 * Compound growth over `trades` repeats. Spot compounds the price move;
 * leverage compounds the trade's ROI on collateral (fees and funding
 * included), so a liquidation wipes the balance.
 */
export const runCompound = (mode, s, r) =>
  mode === "spot" ? compound(s.invest, s.pct, s.trades) : compound(s.invest, Math.max(-100, r?.roi ?? 0), s.trades);

export const runDca = (s) =>
  dcaLadder({ invest: s.invest, entry: s.entry, exit: s.exit, orders: s.dcaOrders, stepPct: s.dcaStep, scale: s.dcaScale, feePct: s.fee });

const SHARE_KEYS = {
  spot: ["asset", "invest", "entry", "exit", "fee", "trades", "dcaOrders", "dcaStep", "dcaScale"],
  leverage: ["asset", "invest", "entry", "exit", "side", "leverage", "fee", "funding", "hours", "mmr", "trades"],
};

export function toShareHash(mode, s) {
  const q = new URLSearchParams();
  for (const k of SHARE_KEYS[mode]) if (s[k] !== "" && s[k] != null) q.set(k, s[k]);
  return `#${mode}?${q.toString()}`;
}

/** Parse "#spot?invest=…" into a partial state, or null if it's for another mode. */
export function fromShareHash(mode, hash) {
  const m = /^#(spot|leverage)\?(.*)$/.exec(hash || "");
  if (!m || m[1] !== mode) return null;
  const q = new URLSearchParams(m[2]);
  const out = {};
  for (const k of SHARE_KEYS[mode]) if (q.has(k)) out[k] = q.get(k);
  return out;
}
