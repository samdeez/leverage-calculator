// Market data for the Market tab. Every source is keyless and fetched in the
// browser; results are cached briefly so tab switches don't hit rate limits.
import { getJson, withRetry } from "./http";
import { jupTopTokens } from "./jupiter";
import { ASSETS, ASSET_SYMBOLS } from "./live";

const CG = "https://api.coingecko.com/api/v3";
const TTL = 120000;
const cache = new Map();

async function cached(key, fn, ttl = TTL) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ttl) return hit.v;
  const v = await fn();
  cache.set(key, { t: Date.now(), v });
  return v;
}

const cgGet = (path) => withRetry(() => getJson(`${CG}${path}`), { tries: 2, base: 3000 });

/** Fear & Greed index, newest first: [{ value, label, t }] */
export const fetchFearGreed = () =>
  cached("fng", async () => {
    const res = await getJson("https://api.alternative.me/fng/?limit=14");
    return (res.data || []).map((d) => ({ value: Number(d.value), label: d.value_classification, t: Number(d.timestamp) * 1000 }));
  }, 600000);

/** Total market: { mcapChange24h, btcDominance, ethDominance, totalMcap } */
export const fetchGlobal = () =>
  cached("global", async () => {
    const d = (await cgGet("/global")).data;
    return {
      mcapChange24h: d.market_cap_change_percentage_24h_usd,
      btcDominance: d.market_cap_percentage?.btc,
      ethDominance: d.market_cap_percentage?.eth,
      totalMcap: d.total_market_cap?.usd,
    };
  });

/** The app's tracked assets with 1h / 24h / 7d / 30d moves and 24h range. */
export const fetchMajors = () =>
  cached("majors", async () => {
    const ids = ASSET_SYMBOLS.map((s) => ASSETS[s].cg).join(",");
    const rows = await cgGet(`/coins/markets?vs_currency=usd&ids=${ids}&price_change_percentage=1h,24h,7d,30d`);
    const bySymbol = Object.fromEntries(ASSET_SYMBOLS.map((s) => [ASSETS[s].cg, s]));
    return rows.map((r) => ({
      symbol: bySymbol[r.id] || r.symbol.toUpperCase(),
      name: r.name,
      icon: r.image,
      price: r.current_price,
      ch1h: r.price_change_percentage_1h_in_currency,
      ch24h: r.price_change_percentage_24h_in_currency,
      ch7d: r.price_change_percentage_7d_in_currency,
      ch30d: r.price_change_percentage_30d_in_currency,
      high24h: r.high_24h,
      low24h: r.low_24h,
      athChange: r.ath_change_percentage,
      mcap: r.market_cap,
      volume: r.total_volume,
    }));
  });

/** Market sectors ("niches") with 24h market-cap change. */
export const fetchNiches = () =>
  cached("niches", async () => {
    const rows = await cgGet("/coins/categories");
    return rows
      .filter((c) => c.market_cap > 0 && c.market_cap_change_24h != null)
      .map((c) => ({
        id: c.id,
        name: c.name,
        mcap: c.market_cap,
        change24h: c.market_cap_change_24h,
        volume: c.volume_24h,
        top: (c.top_3_coins_id || []).slice(0, 3),
        icons: (c.top_3_coins || []).slice(0, 3),
      }));
  }, 300000);

/** Trending Solana tokens from Jupiter, normalized for the given interval. */
export const fetchSolanaTrending = (interval = "1h", category = "toptrending") =>
  cached(`jup:${category}:${interval}`, async () => {
    const rows = await jupTopTokens(category, interval, 30);
    const key = { "5m": "stats5m", "1h": "stats1h", "6h": "stats6h", "24h": "stats24h" }[interval] || "stats1h";
    return (rows || []).map((t) => ({
      mint: t.id,
      symbol: t.symbol,
      name: t.name,
      icon: t.icon,
      price: t.usdPrice,
      mcap: t.mcap,
      liquidity: t.liquidity,
      holders: t.holderCount,
      organic: t.organicScore,
      verified: !!t.isVerified,
      tags: t.tags || [],
      launchpad: t.launchpad,
      stats: t[key] || {},
      audit: t.audit || {},
    }));
  });

/**
 * Load everything; each source fails independently so one blocked API
 * doesn't blank the page. Returns { data, errors }.
 */
export async function fetchMarket(interval = "1h") {
  const sources = {
    fng: fetchFearGreed(),
    global: fetchGlobal(),
    majors: fetchMajors(),
    niches: fetchNiches(),
    trending: fetchSolanaTrending(interval),
  };
  const keys = Object.keys(sources);
  const settled = await Promise.allSettled(Object.values(sources));
  const data = {};
  const errors = {};
  settled.forEach((r, i) => {
    if (r.status === "fulfilled") data[keys[i]] = r.value;
    else errors[keys[i]] = r.reason?.message || "unavailable";
  });
  return { data, errors, at: Date.now() };
}

export const clearMarketCache = () => cache.clear();
