import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Card, Kbd, Segmented } from "../../components/ui";
import { usePortfolio } from "../../context/Portfolio";
import { useToast } from "../../context/Toast";
import { useHotkeys } from "../../hooks/useHotkeys";
import { usePersistentState } from "../../hooks/usePersistentState";
import { fmtCompact, fmtPct, fmtPrice, signClass, timeAgo } from "../../lib/format";
import { alertsStore, uid } from "../../lib/idbStore";
import { IDEA_CATEGORIES, assessToken, generateIdeas, realNiches } from "../../lib/ideas";
import { clearMarketCache, fetchMarket } from "../../lib/market";

const TONES = {
  opportunity: { label: "OPPORTUNITY", cls: "pos" },
  caution: { label: "CAUTION", cls: "warn" },
  risk: { label: "RISK", cls: "neg" },
  info: { label: "INFO", cls: "" },
};
const INTERVALS = ["5m", "1h", "6h", "24h"];
const REFRESH_MS = 180000;

const fngTone = (v) => (v <= 25 ? "neg" : v <= 45 ? "warn" : v >= 75 ? "pos" : "");

export default function Ideas({ active, openCalc }) {
  const p = usePortfolio();
  const toast = useToast();
  const [view, setView] = usePersistentState("levcal:ideas.view.v1", { filter: "all", interval: "1h" });
  const [market, setMarket] = useState({ data: {}, errors: {}, at: 0 });
  const [loading, setLoading] = useState(false);
  const [, tick] = useState(0);

  const load = useCallback(
    async (force = false) => {
      setLoading(true);
      if (force) clearMarketCache();
      try {
        setMarket(await fetchMarket(view.interval));
      } finally {
        setLoading(false);
      }
    },
    [view.interval]
  );

  // Load when the tab opens, then refresh every few minutes while it's visible.
  useEffect(() => {
    if (!active) return undefined;
    load();
    const id = setInterval(() => document.visibilityState !== "hidden" && load(), REFRESH_MS);
    const t = setInterval(() => tick((n) => n + 1), 15000);
    return () => {
      clearInterval(id);
      clearInterval(t);
    };
  }, [active, load]);

  const portfolio = useMemo(
    () => (p.wallets.length ? { total: p.summary.total, assets: p.summary.assets } : null),
    [p.wallets.length, p.summary]
  );
  const ideas = useMemo(() => generateIdeas({ ...market.data, portfolio }), [market.data, portfolio]);
  const shown = view.filter === "all" ? ideas : ideas.filter((i) => i.category === view.filter);
  const counts = useMemo(() => Object.fromEntries(IDEA_CATEGORIES.map((c) => [c.value, c.value === "all" ? ideas.length : ideas.filter((i) => i.category === c.value).length])), [ideas]);

  const runAction = (a) => {
    if (a.kind === "spot" || a.kind === "leverage") openCalc(a.kind, a.patch);
    else if (a.kind === "alert") {
      alertsStore.set((list) => [{ id: uid(), symbol: a.symbol, op: a.op, price: Number(a.price.toPrecision(6)), active: true, createdAt: Date.now() }, ...list]);
      toast(`Alert set: ${a.symbol} ${a.op === "above" ? "≥" : "≤"} $${fmtPrice(a.price)}`, "ok");
    } else if (a.kind === "link") window.open(a.href, "_blank", "noopener");
  };

  useHotkeys(
    "Ideas",
    [
      { id: "refresh", keys: ["u"], label: "Refresh market data", run: () => load(true) },
      {
        id: "filter",
        keys: ["g"],
        label: "Cycle idea category",
        run: () => {
          const vals = IDEA_CATEGORIES.map((c) => c.value);
          setView((v) => ({ ...v, filter: vals[(vals.indexOf(v.filter) + 1) % vals.length] }));
        },
      },
    ],
    { enabled: active }
  );

  const { fng, global, majors, niches, trending } = market.data;
  const errs = Object.entries(market.errors);

  return (
    <div className="ideas">
      <p className="disclaimer muted tiny">
        Automated heuristics from live market data — not financial advice. Always size small and use stops.
      </p>

      <div className="pulse">
        <Card title="Fear & Greed">
          {fng?.length ? (
            <div className="fng">
              <div className={`fngValue ${fngTone(fng[0].value)}`}>{fng[0].value}</div>
              <div>
                <div className="bright">{fng[0].label}</div>
                <div className="fngBars" title="Last 14 days, oldest on the left">
                  {[...fng].reverse().map((d) => (
                    <i key={d.t} style={{ height: `${Math.max(6, d.value)}%` }} className={fngTone(d.value)} title={`${new Date(d.t).toLocaleDateString()}: ${d.value}`} />
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <Skeleton err={market.errors.fng} />
          )}
        </Card>
        <Card title="Market">
          {global ? (
            <div className="statGrid flat">
              <div className="row">
                <span className="rowLabel">Total cap</span>
                <span className="rowValue">${fmtCompact(global.totalMcap, 2)}</span>
              </div>
              <div className="row">
                <span className="rowLabel">24h</span>
                <span className={`rowValue ${signClass(global.mcapChange24h)}`}>{fmtPct(global.mcapChange24h)}</span>
              </div>
              <div className="row">
                <span className="rowLabel">BTC dominance</span>
                <span className="rowValue">{global.btcDominance?.toFixed(1)}%</span>
              </div>
              <div className="row">
                <span className="rowLabel">ETH dominance</span>
                <span className="rowValue">{global.ethDominance?.toFixed(1)}%</span>
              </div>
            </div>
          ) : (
            <Skeleton err={market.errors.global} />
          )}
        </Card>
        <Card title="Majors" className="majorsCard">
          {majors?.length ? (
            <div className="tableScroll">
              <table className="table compactTable">
                <thead>
                  <tr>
                    <th>Asset</th>
                    <th>Price</th>
                    <th>24h</th>
                    <th>7d</th>
                    <th>30d</th>
                  </tr>
                </thead>
                <tbody>
                  {majors.map((m) => (
                    <tr key={m.symbol} className="clickable" title={`Plan ${m.symbol} in Spot`} onClick={() => openCalc("spot", { asset: m.symbol, entry: String(m.price) })}>
                      <td>
                        <b>{m.symbol}</b>
                      </td>
                      <td>${fmtPrice(m.price)}</td>
                      <td className={signClass(m.ch24h)}>{fmtPct(m.ch24h, { dp: 1 })}</td>
                      <td className={signClass(m.ch7d)}>{fmtPct(m.ch7d, { dp: 1 })}</td>
                      <td className={signClass(m.ch30d)}>{fmtPct(m.ch30d, { dp: 1 })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Skeleton err={market.errors.majors} />
          )}
        </Card>
      </div>

      <Card
        title="Ideas"
        actions={
          <>
            <Segmented
              size="sm"
              value={view.filter}
              onChange={(filter) => setView((v) => ({ ...v, filter }))}
              options={IDEA_CATEGORIES.map((c) => ({ ...c, label: `${c.label} ${counts[c.value] || 0}` }))}
            />
            <Kbd combo="g" />
            <button className="ghost" onClick={() => load(true)} disabled={loading} title="Refresh market data">
              {loading ? "…" : "↻"} <Kbd combo="u" />
            </button>
          </>
        }
      >
        <div className="ideaGrid">
          {shown.map((idea) => (
            <IdeaCard key={idea.id} idea={idea} onAction={runAction} />
          ))}
          {!shown.length && (
            <p className="muted small">
              {loading && !market.at
                ? "Reading the market…"
                : view.filter === "portfolio" && !portfolio
                  ? "Add a wallet in the Portfolio tab to get ideas about your own holdings."
                  : "Nothing stands out in this category right now."}
            </p>
          )}
        </div>
        <div className="syncInfo muted tiny">
          {market.at ? `Updated ${timeAgo(market.at)} · refreshes every 3 min` : "Loading…"} · sources: alternative.me, CoinGecko, Jupiter
          {errs.length > 0 && <span className="warn"> · unavailable: {errs.map(([k, v]) => `${k} (${v})`).join(", ")}</span>}
        </div>
      </Card>

      <div className="grid2">
        <SolanaTrending
          trending={trending}
          err={market.errors.trending}
          interval={view.interval}
          setInterval={(interval) => setView((v) => ({ ...v, interval }))}
          openCalc={openCalc}
        />
        <NicheBoard niches={niches} err={market.errors.niches} />
      </div>
    </div>
  );
}

function Skeleton({ err }) {
  return <div className="chartEmpty" style={{ height: 90 }}>{err ? `Unavailable: ${err}` : "Loading…"}</div>;
}

function IdeaCard({ idea, onAction }) {
  const tone = TONES[idea.tone] || TONES.info;
  return (
    <article className={`idea ${idea.tone}`}>
      <header>
        <span className={`badge ${tone.cls}`}>{tone.label}</span>
        <span className="muted tiny">{idea.category}</span>
        <span className="ideaScore muted tiny" title="How strongly the rules fired (0–100)">
          {Math.round(idea.score)}
        </span>
      </header>
      <h4>
        {idea.icon && <img src={idea.icon} alt="" width="18" height="18" loading="lazy" />}
        {idea.title}
      </h4>
      <p className="small">{idea.summary}</p>
      {idea.points?.length > 0 && (
        <ul className="ideaPoints muted small">
          {idea.points.map((pt, i) => (
            <li key={i}>{pt}</li>
          ))}
        </ul>
      )}
      {idea.metrics?.length > 0 && (
        <div className="ideaMetrics">
          {idea.metrics.map((m) => (
            <span key={m.label} className="chip">
              <span className="muted">{m.label}</span> <b className={m.tone || ""}>{m.value}</b>
            </span>
          ))}
        </div>
      )}
      {idea.actions?.length > 0 && (
        <div className="ideaActions">
          {idea.actions.map((a) => (
            <button key={a.label} type="button" className={a.kind === "link" ? "ghost" : ""} onClick={() => onAction(a)}>
              {a.label}
              {a.kind === "link" && " ↗"}
            </button>
          ))}
        </div>
      )}
    </article>
  );
}

function SolanaTrending({ trending, err, interval, setInterval, openCalc }) {
  const rows = useMemo(() => (trending || []).map((t) => ({ t, ...assessToken(t) })), [trending]);
  return (
    <Card
      title="Trending on Solana"
      actions={<Segmented size="sm" value={interval} onChange={setInterval} options={INTERVALS.map((i) => ({ value: i, label: i }))} />}
    >
      {!trending ? (
        <Skeleton err={err} />
      ) : (
        <div className="tableScroll">
          <table className="table compactTable">
            <thead>
              <tr>
                <th>Token</th>
                <th>Price</th>
                <th>Change</th>
                <th title="Buy volume ÷ sell volume over the interval">Buy/Sell</th>
                <th>Liquidity</th>
                <th title="Jupiter organic score: share of real, non-bot activity">Organic</th>
                <th>Safety</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ t, flags, ratio }) => (
                <tr key={t.mint} className="clickable" title={`Plan ${t.symbol} in Spot`} onClick={() => openCalc("spot", { asset: t.symbol.slice(0, 10).toUpperCase(), entry: String(t.price) })}>
                  <td>
                    <div className="assetCell">
                      {t.icon ? <img src={t.icon} alt="" width="20" height="20" loading="lazy" /> : <span className="iconStub">{t.symbol?.[0]}</span>}
                      <div>
                        <b>{t.symbol}</b>
                        <div className="muted tiny">{t.launchpad || (t.tags.includes("lst") ? "LST" : t.verified ? "verified" : "")}</div>
                      </div>
                    </div>
                  </td>
                  <td>${fmtPrice(t.price)}</td>
                  <td className={signClass(t.stats.priceChange)}>{fmtPct(t.stats.priceChange ?? 0, { dp: 1 })}</td>
                  <td className={ratio >= 1.1 ? "pos" : ratio <= 0.9 ? "neg" : ""}>{ratio.toFixed(2)}x</td>
                  <td>${fmtCompact(t.liquidity, 1)}</td>
                  <td>{Math.round(t.organic || 0)}</td>
                  <td>
                    {flags.length ? (
                      <span className={`badge ${flags.length >= 2 ? "neg" : "warn"}`} title={flags.join("\n")}>
                        {flags.length} flag{flags.length > 1 ? "s" : ""}
                      </span>
                    ) : (
                      <span className="badge pos">OK</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function NicheBoard({ niches, err }) {
  const { up, down, max } = useMemo(() => {
    const big = realNiches(niches).filter((n) => n.mcap >= 300e6);
    const sorted = [...big].sort((a, b) => b.change24h - a.change24h);
    const up = sorted.slice(0, 7);
    const down = sorted.slice(-7).reverse();
    const max = Math.max(1, ...[...up, ...down].map((n) => Math.abs(n.change24h)));
    return { up, down, max };
  }, [niches]);

  const Bar = ({ n }) => (
    <a className="nicheRow" href={`https://www.coingecko.com/en/categories/${n.id}`} target="_blank" rel="noreferrer" title={`Market cap $${fmtCompact(n.mcap, 1)}`}>
      <span className="nicheName">{n.name}</span>
      <span className="nicheBar">
        <i className={n.change24h >= 0 ? "pos" : "neg"} style={{ width: `${(Math.abs(n.change24h) / max) * 100}%` }} />
      </span>
      <span className={`nicheVal ${signClass(n.change24h)}`}>{fmtPct(n.change24h, { dp: 1 })}</span>
    </a>
  );

  return (
    <Card title="Niches · 24h" actions={<span className="muted tiny">sectors over $300M</span>}>
      {!niches ? (
        <Skeleton err={err} />
      ) : (
        <div className="niches">
          <p className="muted tiny">Strongest</p>
          {up.map((n) => (
            <Bar key={n.id} n={n} />
          ))}
          <p className="muted tiny">Weakest</p>
          {down.map((n) => (
            <Bar key={n.id} n={n} />
          ))}
        </div>
      )}
    </Card>
  );
}

