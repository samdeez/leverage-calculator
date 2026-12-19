// Rule-based market insights. Pure functions: market + portfolio data in,
// ranked ideas out. Every idea explains its reasoning in `points` and offers
// concrete next steps in `actions`. These are heuristics, not advice.
import { clamp, num, priceDecimals, toNumStr } from "./math";

const STABLES = new Set(["USDC", "USDT", "DAI", "PYUSD", "USDS", "FDUSD", "USDE", "USD1", "USDG", "JUPUSD"]);
const isStable = (sym = "") => STABLES.has(sym.toUpperCase());
const px = (p) => toNumStr(p, priceDecimals(p));
const pct = (v, dp = 1) => `${v > 0 ? "+" : ""}${num(v).toFixed(dp)}%`;

/** Largest leverage whose liquidation stays beyond the stop (with buffer). */
export function safeLeverage(entry, stop, cap = 5) {
  const dist = Math.abs(entry - stop) / entry;
  if (!dist) return 1;
  return clamp(Math.floor(0.8 / dist), 1, cap);
}

/* ------------------------------------------------------------- regime */

function regimeIdeas({ fng, global, majors }) {
  const out = [];
  const now = fng?.[0];
  if (!now) return out;
  const weekAvg = fng.slice(0, 7).reduce((s, d) => s + d.value, 0) / Math.min(7, fng.length);
  const sol = majors?.find((m) => m.symbol === "SOL");
  const points = [
    `Fear & Greed is ${now.value} (${now.label}), 7-day average ${weekAvg.toFixed(0)}.`,
    global?.mcapChange24h != null && `Total crypto market cap ${pct(global.mcapChange24h)} in 24h.`,
    global?.btcDominance != null &&
      `Bitcoin dominance ${global.btcDominance.toFixed(1)}%${global.btcDominance > 55 ? " — money is favouring BTC over altcoins" : ""}.`,
  ].filter(Boolean);

  if (now.value <= 25) {
    out.push({
      id: "regime-fear",
      category: "market",
      tone: "opportunity",
      score: 75 + (25 - now.value),
      title: "Extreme fear: accumulate slowly, skip leverage",
      summary: "Sentiment is washed out. Historically better for patient spot buying in tranches than for leveraged bets, which get shaken out by volatility.",
      points: [...points, "A DCA ladder spreads entries so a further drop lowers your average instead of hurting."],
      metrics: [{ label: "Fear & Greed", value: String(now.value), tone: "neg" }],
      actions: sol
        ? [{ kind: "spot", label: "Plan a SOL DCA ladder", patch: { asset: "SOL", entry: px(sol.price), dcaOrders: "5", dcaStep: "4", dcaScale: "1.2", exit: px(sol.price * 1.15) } }]
        : [],
    });
  } else if (now.value >= 75) {
    out.push({
      id: "regime-greed",
      category: "market",
      tone: "caution",
      score: 70 + (now.value - 75),
      title: "Greed is high: take profits, lower leverage",
      summary: "Euphoric sentiment tends to precede sharp pullbacks. Locking in gains and trimming leverage protects what you've made.",
      points: [...points, "Don't get greedy! Consider selling a slice of winners and moving stops up."],
      metrics: [{ label: "Fear & Greed", value: String(now.value), tone: "pos" }],
      actions: [],
    });
  } else {
    out.push({
      id: "regime-neutral",
      category: "market",
      tone: "info",
      score: 30,
      title: `Sentiment ${now.label.toLowerCase()} (${now.value})`,
      summary: now.value > weekAvg ? "Sentiment is improving versus last week." : "Sentiment is cooling versus last week.",
      points,
      metrics: [{ label: "Fear & Greed", value: String(now.value) }],
      actions: [],
    });
  }
  return out;
}

/* -------------------------------------------------------------- majors */

function majorIdeas({ majors }) {
  const out = [];
  for (const m of majors || []) {
    if (!m.price || m.ch24h == null) continue;
    const base = { category: "majors", asset: m.symbol, icon: m.icon };
    const metrics = [
      { label: "24h", value: pct(m.ch24h), tone: m.ch24h >= 0 ? "pos" : "neg" },
      { label: "7d", value: pct(m.ch7d ?? 0), tone: (m.ch7d ?? 0) >= 0 ? "pos" : "neg" },
    ];

    if (m.ch24h >= 12 || (m.ch7d ?? 0) >= 35) {
      out.push({
        ...base,
        id: `hot-${m.symbol}`,
        tone: "caution",
        score: 55 + Math.min(30, m.ch24h),
        title: `${m.symbol} is extended: consider partial profits`,
        summary: `${m.symbol} ran ${pct(m.ch24h)} in 24h${m.ch7d != null ? ` and ${pct(m.ch7d)} this week` : ""}. Moves this fast often retrace.`,
        points: ["Take some profit while you can, or trail a stop below the 24h low.", `24h low: $${px(m.low24h)}.`],
        metrics,
        actions: [{ kind: "alert", label: `Alert if ${m.symbol} drops 5%`, symbol: m.symbol, op: "below", price: m.price * 0.95 }],
      });
      continue;
    }

    if (m.ch24h <= -10) {
      out.push({
        ...base,
        id: `knife-${m.symbol}`,
        tone: "risk",
        score: 50 + Math.min(30, -m.ch24h),
        title: `${m.symbol} is falling hard (${pct(m.ch24h)})`,
        summary: "Catching a falling knife is risky. Wait for stabilisation, or ladder small buys well below the current price.",
        points: [`24h range $${px(m.low24h)} – $${px(m.high24h)}.`, "Avoid leveraged longs until volatility settles."],
        metrics,
        actions: [{ kind: "spot", label: "Ladder below the price", patch: { asset: m.symbol, entry: px(m.price * 0.97), dcaOrders: "5", dcaStep: "5", dcaScale: "1.3", exit: px(m.price) } }],
      });
      continue;
    }

    if ((m.ch7d ?? 0) <= -10 && m.ch24h > 0) {
      const target = m.price * (1 + Math.min(Math.abs(m.ch7d) / 2, 15) / 100);
      const stop = Math.min(m.low24h, m.price * 0.97) * 0.98;
      const rr = (target - m.price) / (m.price - stop);
      out.push({
        ...base,
        id: `bounce-${m.symbol}`,
        tone: "opportunity",
        score: 50 + Math.min(30, Math.abs(m.ch7d)) + (rr >= 2 ? 10 : 0),
        title: `${m.symbol} bounce setup`,
        summary: `Down ${pct(m.ch7d)} this week but turning up today (${pct(m.ch24h)}). A relief bounce toward half the weekly loss is a common pattern.`,
        points: [`Entry ~$${px(m.price)}, target $${px(target)}, stop $${px(stop)} (below the 24h low).`, `Reward : risk ≈ 1 : ${rr.toFixed(1)}.`],
        metrics: [...metrics, { label: "R:R", value: `1:${rr.toFixed(1)}`, tone: rr >= 2 ? "pos" : "" }],
        actions: [
          { kind: "spot", label: "Plan in Spot", patch: { asset: m.symbol, entry: px(m.price), exit: px(target) } },
          { kind: "alert", label: "Alert at stop", symbol: m.symbol, op: "below", price: stop },
        ],
      });
      continue;
    }

    if (m.high24h && m.price >= m.high24h * 0.985 && m.ch24h >= 3 && (m.ch7d ?? 0) > 0) {
      const stop = m.low24h * 0.99;
      const lev = safeLeverage(m.price, stop, 3);
      const target = m.price * (1 + Math.min(m.ch24h, 10) / 100);
      out.push({
        ...base,
        id: `breakout-${m.symbol}`,
        tone: "opportunity",
        score: 45 + Math.min(25, m.ch24h),
        title: `${m.symbol} pressing its 24h high`,
        summary: `Trading near the day's high with momentum (${pct(m.ch24h)} 24h, ${pct(m.ch7d)} 7d). Breakouts can extend, but size so the 24h low is your stop.`,
        points: [
          `Stop below the 24h low at $${px(stop)}.`,
          `Max ${lev}x keeps liquidation beyond that stop.`,
        ],
        metrics: [...metrics, { label: "Safe lev.", value: `${lev}x` }],
        actions: [
          { kind: "leverage", label: `Plan ${lev}x long`, patch: { asset: m.symbol, side: "long", leverage: String(lev), entry: px(m.price), exit: px(target) } },
          { kind: "alert", label: "Alert at stop", symbol: m.symbol, op: "below", price: stop },
        ],
      });
    }
  }
  // On a broad move many majors trigger the same breakout rule; keep the two
  // strongest and summarise the rest as one market-wide note.
  const breakouts = out.filter((i) => i.id.startsWith("breakout-")).sort((a, b) => b.score - a.score);
  let ideas = out.filter((i) => !i.id.startsWith("breakout-")).concat(breakouts.slice(0, 2));
  if (breakouts.length >= 3) {
    const names = breakouts.map((i) => i.asset);
    ideas.push({
      id: "broad-rally",
      category: "majors",
      tone: "info",
      score: 40 + breakouts.length,
      title: `Broad rally: ${names.length} majors pressing their 24h highs`,
      summary: `${names.join(", ")} are all near the day's high. When everything moves together, the market is driving — favour the strongest names and keep stops tight.`,
      points: ["Correlated moves reverse together too: don't stack several leveraged longs on the same move."],
      metrics: [],
      actions: [],
    });
  }
  return ideas.sort((a, b) => b.score - a.score).slice(0, 6);
}

/* -------------------------------------------------------------- niches */

// CoinGecko also lists investor portfolios as "categories"; they aren't sectors.
export const realNiches = (niches) => (niches || []).filter((n) => !/portfolio|holdings/i.test(n.name));

function nicheIdeas({ niches }) {
  const big = realNiches(niches).filter((n) => n.mcap >= 300e6);
  const up = [...big].sort((a, b) => b.change24h - a.change24h).filter((n) => n.change24h > 3).slice(0, 3);
  const down = [...big].sort((a, b) => a.change24h - b.change24h).filter((n) => n.change24h < -3).slice(0, 2);
  const nice = (id) => id.replace(/-/g, " ");
  return [
    ...up.map((n, i) => ({
      id: `niche-up-${n.id}`,
      category: "niches",
      tone: "opportunity",
      score: 55 - i * 5 + Math.min(20, n.change24h),
      title: `Money rotating into ${n.name}`,
      summary: `This sector's market cap is ${pct(n.change24h)} in 24h — one of the strongest groups above $300M.`,
      points: [n.top.length && `Leaders: ${n.top.map(nice).join(", ")}.`, "Sector rotations often run for days; leaders move first, laggards follow."].filter(Boolean),
      metrics: [{ label: "24h", value: pct(n.change24h), tone: "pos" }],
      icons: n.icons,
      actions: [{ kind: "link", label: "View sector", href: `https://www.coingecko.com/en/categories/${n.id}` }],
    })),
    ...down.map((n) => ({
      id: `niche-down-${n.id}`,
      category: "niches",
      tone: "caution",
      score: 35 + Math.min(15, -n.change24h),
      title: `${n.name} is weak`,
      summary: `Sector market cap ${pct(n.change24h)} in 24h. Avoid fresh longs here until it stabilises.`,
      points: n.top.length ? [`Largest names: ${n.top.map(nice).join(", ")}.`] : [],
      metrics: [{ label: "24h", value: pct(n.change24h), tone: "neg" }],
      icons: n.icons,
      actions: [{ kind: "link", label: "View sector", href: `https://www.coingecko.com/en/categories/${n.id}` }],
    })),
  ];
}

/* ------------------------------------------------------- solana tokens */

/** Safety and quality read on a trending token. */
export function assessToken(t) {
  const a = t.audit || {};
  const s = t.stats || {};
  const flags = [];
  if (!t.verified) flags.push("not verified");
  if (a.isSus) flags.push("flagged suspicious");
  if (a.mintAuthorityDisabled === false) flags.push("mint authority enabled");
  if (a.freezeAuthorityDisabled === false) flags.push("freeze authority enabled");
  if (num(a.topHoldersPercentage) > 50) flags.push(`top holders own ${num(a.topHoldersPercentage).toFixed(0)}%`);
  if (num(a.devBalancePercentage) > 5) flags.push(`dev holds ${num(a.devBalancePercentage).toFixed(1)}%`);
  if (num(t.liquidity) < 100e3) flags.push("thin liquidity");
  const buys = num(s.buyVolume);
  const sells = num(s.sellVolume);
  const ratio = sells ? buys / sells : buys ? 2 : 1;
  const quality =
    num(t.organic) * 0.5 +
    clamp((ratio - 1) * 60, -20, 25) +
    clamp(num(s.priceChange), -10, 20) +
    (num(s.numNetBuyers) > 0 ? 5 : -5) -
    flags.length * 12;
  return { flags, ratio, quality };
}

function solanaIdeas({ trending }) {
  const out = [];
  const scored = (trending || []).map((t) => ({ t, ...assessToken(t) }));
  const good = scored
    .filter(({ t, flags, ratio }) => !flags.length && num(t.organic) >= 40 && num(t.mcap) >= 500e3 && ratio >= 1.1 && num(t.stats.priceChange) > 0)
    .sort((a, b) => b.quality - a.quality)
    .slice(0, 4);
  good.forEach(({ t, ratio, quality }) => {
    out.push({
      id: `sol-mom-${t.mint}`,
      category: "solana",
      tone: "opportunity",
      score: clamp(40 + quality * 0.5, 40, 85),
      title: `${t.symbol}: momentum with real buyers`,
      summary: `Trending on Solana with ${ratio.toFixed(2)}x more buy than sell volume and an organic score of ${num(t.organic).toFixed(0)}. Authorities are revoked and holders are spread out.`,
      points: [
        `Price ${pct(t.stats.priceChange)} over the interval, ${num(t.stats.numNetBuyers)} net new buyers.`,
        `Liquidity $${Math.round(num(t.liquidity)).toLocaleString("en-US")}, market cap $${Math.round(num(t.mcap)).toLocaleString("en-US")}.`,
        "Small caps move both ways fast: size small and set a stop.",
      ],
      metrics: [
        { label: "Buy/sell", value: `${ratio.toFixed(2)}x`, tone: "pos" },
        { label: "Organic", value: num(t.organic).toFixed(0) },
      ],
      icon: t.icon,
      actions: [
        { kind: "spot", label: "Plan in Spot", patch: { asset: t.symbol.slice(0, 10).toUpperCase(), entry: px(t.price), pct: "20" } },
        { kind: "link", label: "Open on Jupiter", href: `https://jup.ag/swap/SOL-${t.mint}` },
      ],
    });
  });

  const risky = scored
    .filter(({ t, flags }) => flags.length >= 2 && num(t.stats.priceChange) > 10)
    .sort((a, b) => num(b.t.stats.priceChange) - num(a.t.stats.priceChange))
    .slice(0, 2);
  risky.forEach(({ t, flags }) => {
    out.push({
      id: `sol-risk-${t.mint}`,
      category: "solana",
      tone: "risk",
      score: 45,
      title: `${t.symbol}: hype with red flags`,
      summary: `Pumping ${pct(t.stats.priceChange)} but ${flags.slice(0, 3).join(", ")}. These are common rug-pull ingredients.`,
      points: flags.map((f) => `• ${f}`),
      metrics: [{ label: "Change", value: pct(t.stats.priceChange), tone: "pos" }],
      icon: t.icon,
      actions: [{ kind: "link", label: "Inspect on Jupiter", href: `https://jup.ag/tokens/${t.mint}` }],
    });
  });
  return out;
}

/* ------------------------------------------------------------ portfolio */

function portfolioIdeas({ portfolio, fng }) {
  const out = [];
  if (!portfolio?.total) return out;
  const { total, assets } = portfolio;
  const stable = assets.filter((a) => isStable(a.symbol)).reduce((s, a) => s + a.value, 0);
  const stableShare = (stable / total) * 100;
  const risk = [...assets].filter((a) => !isStable(a.symbol)).sort((a, b) => b.value - a.value);
  const top = risk[0];
  const mood = fng?.[0]?.value;

  if (top && (top.value / total) * 100 > 60) {
    const share = (top.value / total) * 100;
    out.push({
      id: "pf-concentration",
      category: "portfolio",
      tone: "caution",
      score: 50 + Math.min(30, share - 60),
      title: `${share.toFixed(0)}% of your portfolio is ${top.symbol}`,
      summary: "A single asset dominates your holdings. A bad day for it is a bad day for everything you own.",
      points: ["Consider trimming into stablecoins or spreading across a few uncorrelated assets."],
      metrics: [{ label: top.symbol, value: `${share.toFixed(0)}%` }],
      actions: [],
    });
  }

  if (mood != null && mood <= 25 && stableShare >= 30) {
    out.push({
      id: "pf-dry-powder",
      category: "portfolio",
      tone: "opportunity",
      score: 65,
      title: `You hold ${stableShare.toFixed(0)}% in stablecoins during extreme fear`,
      summary: "That's dry powder. Deploying a slice gradually during fear has historically paid off better than buying during greed.",
      points: [`Stablecoins: $${Math.round(stable).toLocaleString("en-US")}.`, "Plan a ladder rather than one big buy."],
      metrics: [{ label: "Stables", value: `${stableShare.toFixed(0)}%` }],
      actions: [{ kind: "spot", label: "Plan a DCA ladder", patch: { invest: String(Math.round(stable * 0.25)), dcaOrders: "5", dcaStep: "4" } }],
    });
  }
  if (mood != null && mood >= 75 && stableShare < 10) {
    out.push({
      id: "pf-no-cash",
      category: "portfolio",
      tone: "caution",
      score: 60,
      title: "Almost no stablecoins while the market is greedy",
      summary: `Only ${stableShare.toFixed(0)}% of your portfolio is in stables. Raising some cash now gives you options if the market pulls back.`,
      points: [],
      metrics: [{ label: "Stables", value: `${stableShare.toFixed(0)}%` }],
      actions: [],
    });
  }

  for (const a of risk) {
    if (a.value < 50 || a.change24h == null) continue;
    if (a.change24h >= 20) {
      out.push({
        id: `pf-winner-${a.id}`,
        category: "portfolio",
        tone: "opportunity",
        score: 55 + Math.min(25, a.change24h / 2),
        title: `${a.symbol} is up ${pct(a.change24h)} today`,
        summary: `Your ${a.symbol} position is worth $${Math.round(a.value).toLocaleString("en-US")}. Don't get greedy — taking a slice of profit locks part of the move in.`,
        points: [],
        metrics: [{ label: "24h", value: pct(a.change24h), tone: "pos" }],
        actions: a.liveSymbol ? [{ kind: "alert", label: "Alert on a 7% pullback", symbol: a.liveSymbol, op: "below", price: a.price * 0.93 }] : [],
      });
    } else if (a.change24h <= -15) {
      out.push({
        id: `pf-loser-${a.id}`,
        category: "portfolio",
        tone: "caution",
        score: 45 + Math.min(20, -a.change24h / 2),
        title: `${a.symbol} is down ${pct(a.change24h)} today`,
        summary: "Check whether your reason for holding still stands. Stick to the plan — don't panic-sell, but don't average down blindly either.",
        points: [],
        metrics: [{ label: "24h", value: pct(a.change24h), tone: "neg" }],
        actions: [],
      });
    }
  }

  const unverified = assets.filter((a) => a.chain === "solana" && !a.verified && a.value >= 10);
  if (unverified.length) {
    out.push({
      id: "pf-unverified",
      category: "portfolio",
      tone: "risk",
      score: 40,
      title: `${unverified.length} unverified token${unverified.length > 1 ? "s" : ""} in your wallets`,
      summary: "Unverified tokens can be illiquid or malicious. Their displayed value may not be realisable.",
      points: unverified.slice(0, 5).map((a) => `• ${a.symbol}: $${Math.round(a.value).toLocaleString("en-US")}`),
      metrics: [],
      actions: [],
    });
  }
  return out;
}

/** All ideas, highest score first. */
export function generateIdeas(data = {}) {
  return [
    ...regimeIdeas(data),
    ...majorIdeas(data),
    ...nicheIdeas(data),
    ...solanaIdeas(data),
    ...portfolioIdeas(data),
  ].sort((a, b) => b.score - a.score);
}

export const IDEA_CATEGORIES = [
  { value: "all", label: "All" },
  { value: "market", label: "Market" },
  { value: "majors", label: "Majors" },
  { value: "solana", label: "Solana" },
  { value: "niches", label: "Niches" },
  { value: "portfolio", label: "Portfolio" },
];
