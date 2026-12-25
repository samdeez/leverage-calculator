// Token details and search, from Jupiter's token list (any mint can be pasted).
import { chunk, getJson } from "../http";
import { SOL_MINT, jupTopTokens, jupTrade } from "../jupiter";

export const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const USDT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const STABLES = new Set([USDC, USDT, "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", "USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA"]);
export const isStable = (mint) => STABLES.has(mint);

export const POPULAR = [
  SOL_MINT,
  USDC,
  USDT,
  "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
  "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
  "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
  "jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL",
  "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R",
  "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn",
];

// Enough to draw the default pair before anything has loaded.
export const SEED = {
  [SOL_MINT]: { mint: SOL_MINT, symbol: "SOL", name: "Solana", decimals: 9, verified: true, warnings: [] },
  [USDC]: { mint: USDC, symbol: "USDC", name: "USD Coin", decimals: 6, verified: true, warnings: [] },
};

export function normalizeToken(t) {
  const audit = t.audit || {};
  const warnings = [];
  if (audit.isSus) warnings.push("Flagged as suspicious");
  if (!t.isVerified) {
    warnings.push("Not verified");
    if (audit.mintAuthorityDisabled === false) warnings.push("More can be minted");
    if (audit.freezeAuthorityDisabled === false) warnings.push("Can be frozen in your wallet");
    if (audit.topHoldersPercentage > 50) warnings.push(`Top holders own ${Math.round(audit.topHoldersPercentage)}%`);
    if (t.liquidity != null && t.liquidity < 20000) warnings.push("Very low liquidity");
  }
  const day = t.stats24h || {};
  return {
    mint: t.id,
    symbol: t.id === SOL_MINT ? "SOL" : t.symbol,
    name: t.id === SOL_MINT ? "Solana" : t.name,
    icon: /^https:\/\//.test(t.icon || "") ? t.icon : null,
    decimals: t.decimals,
    verified: !!t.isVerified,
    warnings,
    price: t.usdPrice ?? null,
    change24h: day.priceChange ?? null,
    volume24h: (day.buyVolume || 0) + (day.sellVolume || 0),
    mcap: t.mcap ?? null,
    liquidity: t.liquidity ?? null,
    holders: t.holderCount ?? null,
  };
}

const cache = new Map(); // mint -> { at, token }
const remember = (list) =>
  list.map((t) => {
    const token = normalizeToken(t);
    cache.set(token.mint, { at: Date.now(), token });
    return token;
  });

/**
 * Jupiter's website endpoint first: it isn't counted against the API allowance
 * that quotes need. It's undocumented, so the official one stands behind it.
 */
async function search(query, signal) {
  try {
    const list = await getJson(`https://datapi.jup.ag/v1/assets/search?query=${encodeURIComponent(query)}`, { signal, timeout: 4000 });
    if (Array.isArray(list)) return list;
  } catch (err) {
    if (signal?.aborted) throw err;
  }
  return jupTrade(`/tokens/v2/search?query=${encodeURIComponent(query)}`, { signal });
}

/** Tokens by mint, refreshed when older than `maxAge`. Unknown mints are left out. */
export async function loadTokens(mints, maxAge = 60000) {
  const want = [...new Set(mints)];
  const stale = want.filter((m) => !(Date.now() - (cache.get(m)?.at || 0) < maxAge));
  for (const group of chunk(stale, 100)) remember(await search(group.join(",")));
  return Object.fromEntries(want.map((m) => [m, cache.get(m)?.token]).filter(([, t]) => t));
}

export const searchTokens = async (query, signal) => remember(await search(query.trim(), signal));

let trending = null;
export async function trendingTokens() {
  if (!trending || Date.now() - trending.at > 120000) trending = { at: Date.now(), list: remember(await jupTopTokens("toptrending", "1h", 20)) };
  return trending.list;
}

/* ------------------------------------------------------------- price chart */

export const TIMEFRAMES = [
  { value: "5m", label: "5m", jup: "5_MINUTE", gecko: ["minute", 5] },
  { value: "15m", label: "15m", jup: "15_MINUTE", gecko: ["minute", 15] },
  { value: "1h", label: "1H", jup: "1_HOUR", gecko: ["hour", 1] },
  { value: "4h", label: "4H", jup: "4_HOUR", gecko: ["hour", 4] },
  { value: "1d", label: "1D", jup: "1_DAY", gecko: ["day", 1] },
];

/** Candles oldest first: [{ t (ms), o, h, l, c, v }] */
export async function fetchCandles(mint, timeframe, count = 90) {
  const tf = TIMEFRAMES.find((x) => x.value === timeframe) || TIMEFRAMES[2];
  try {
    const d = await getJson(`https://datapi.jup.ag/v2/charts/${mint}?interval=${tf.jup}&to=${Date.now()}&candles=${count}&type=price&quote=usd`, { timeout: 7000 });
    if (d.candles?.length) return d.candles.map((c) => ({ t: c.time * 1000, o: c.open, h: c.high, l: c.low, c: c.close, v: c.volume || 0 }));
  } catch {
    /* fall through */
  }
  const gecko = "https://api.geckoterminal.com/api/v2/networks/solana";
  const pools = await getJson(`${gecko}/tokens/${mint}/pools?page=1`, { timeout: 7000 });
  const pool = pools.data?.[0]?.attributes?.address;
  if (!pool) return [];
  const [unit, step] = tf.gecko;
  const d = await getJson(`${gecko}/pools/${pool}/ohlcv/${unit}?aggregate=${step}&limit=${count}&currency=usd&token=${mint}`, { timeout: 7000 });
  return (d.data?.attributes?.ohlcv_list || []).map(([t, o, h, l, c, v]) => ({ t: t * 1000, o, h, l, c, v })).reverse();
}
