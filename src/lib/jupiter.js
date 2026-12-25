// Jupiter Price V3 + Tokens V2. Keyless use is limited to 5 requests per 10s
// (10 with a free key), so every request goes through a sliding-window limiter
// and token metadata is cached in IndexedDB.
import { chunk, getJson, windowLimiter, withRetry } from "./http";
import { idbGet, idbSet } from "./storage";
import { getSettings } from "./settingsStore";

const BASE = "https://api.jup.ag";
export const SOL_MINT = "So11111111111111111111111111111111111111112";

const headers = () => {
  const key = getSettings().jupiterKey;
  return key ? { "x-api-key": key } : undefined;
};
const limiter = windowLimiter(() => (getSettings().jupiterKey ? 10 : 5), 10300);
// Every Jupiter call goes through the limiter and is retried on 429.
const limit = (fn) => withRetry(() => limiter(fn));

/** A trading request: ahead of background work, no slow retries, cancellable. */
export const jupTrade = (path, { signal, timeout = 8000 } = {}) =>
  limiter(() => getJson(`${BASE}${path}`, { headers: headers(), signal, timeout }), { urgent: true, signal });

/** Land a signed swap. /execute has its own rate limit, so it skips the limiter. */
export const jupExecute = (body) => getJson(`${BASE}/swap/v2/execute`, { method: "POST", headers: headers(), body, timeout: 45000 });

// Tokens Jupiter has no market for (spam, dead memecoins). Wallets can hold
// hundreds, so they're skipped for a few hours instead of using up the limit.
const UNPRICED_KEY = "unpricedMints.v1";
const UNPRICED_TTL = 6 * 3600e3;
let unpriced = null;

/**
 * Prices for many mints: { [mint]: { usdPrice, priceChange24h, decimals } | null }.
 * null means no price (dead tokens come back with a −100% change and no price); a missing key means that batch failed, so
 * callers can keep the last known price. Mints are asked in the given order,
 * 50 per request, and `onBatch(partial)` delivers each batch as it lands.
 * Throws only when every batch failed.
 */
export async function jupPrices(mints, onBatch) {
  unpriced ||= (await idbGet(UNPRICED_KEY, {})) || {};
  const now = Date.now();
  const out = {};
  const ask = [];
  for (const m of new Set(mints)) {
    if (!m) continue;
    if (now - (unpriced[m] || 0) < UNPRICED_TTL) out[m] = null;
    else ask.push(m);
  }
  if (onBatch && Object.keys(out).length) onBatch(out);
  const groups = chunk(ask, 50);
  const results = await Promise.allSettled(
    groups.map(async (group) => {
      const res = await limit(() => getJson(`${BASE}/price/v3?ids=${group.join(",")}`, { headers: headers() }));
      const part = Object.fromEntries(group.map((m) => [m, res?.[m]?.usdPrice ? res[m] : null]));
      for (const m of group) if (!part[m]) unpriced[m] = now;
      Object.assign(out, part);
      onBatch?.(part);
    })
  );
  if (groups.length) idbSet(UNPRICED_KEY, unpriced);
  if (groups.length && results.every((r) => r.status === "rejected")) throw results[0].reason;
  return out;
}

let metaMem = null;
const META_KEY = "tokenMeta.v1";

/** Metadata already cached, without any request. */
export async function loadMeta() {
  if (!metaMem) metaMem = (await idbGet(META_KEY, {})) || {};
  return metaMem;
}

/** Cached token metadata: { [mint]: { symbol, name, icon, decimals, verified } } */
export async function jupTokenMeta(mints) {
  const meta = await loadMeta();
  const missing = [...new Set(mints)].filter((m) => m && !meta[m]);
  for (const group of chunk(missing, 100)) {
    try {
      const res = await limit(() =>
        getJson(`${BASE}/tokens/v2/search?query=${group.join(",")}`, { headers: headers() })
      );
      for (const t of res || []) {
        meta[t.id] = {
          symbol: t.symbol,
          name: t.name,
          icon: t.icon,
          decimals: t.decimals,
          verified: !!t.isVerified,
          sus: !!t.audit?.isSus,
        };
      }
      // Remember unknown mints too, so we don't re-query them every refresh.
      for (const m of group) if (!meta[m]) meta[m] = { symbol: m.slice(0, 4), name: "Unknown token", unknown: true };
    } catch {
      break;
    }
  }
  if (missing.length) idbSet(META_KEY, meta);
  return meta;
}

/**
 * Wallet balances from Jupiter (keyless). Used when the Solana RPC refuses
 * getTokenAccountsByOwner, which most free public RPCs now do.
 * Returns { lamports, tokens: { [mint]: uiAmount } }.
 */
export async function jupHoldings(address) {
  const res = await limit(() => getJson(`${BASE}/ultra/v1/holdings/${address}`, { headers: headers() }));
  const tokens = {};
  for (const [mint, accounts] of Object.entries(res?.tokens || {})) {
    const ui = (accounts || []).reduce((s, a) => s + Number(a.uiAmountString ?? a.uiAmount ?? 0), 0);
    if (ui > 0) tokens[mint] = ui;
  }
  return { lamports: Number(res?.amount || 0), tokens };
}

/**
 * Trending Solana tokens from Jupiter. category: toptrending | toptraded |
 * toporganicscore; interval: 5m | 1h | 6h | 24h.
 */
export async function jupTopTokens(category = "toptrending", interval = "1h", limitN = 30) {
  return limit(() => getJson(`${BASE}/tokens/v2/${category}/${interval}?limit=${limitN}`, { headers: headers() }));
}
