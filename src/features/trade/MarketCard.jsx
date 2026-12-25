import React, { useEffect, useState } from "react";
import CandleChart from "../../components/charts/CandleChart";
import { Segmented } from "../../components/ui";
import { useToast } from "../../context/Toast";
import { usePersistentState } from "../../hooks/usePersistentState";
import { fmtCompact, fmtPct, fmtPrice, shortAddr, signClass } from "../../lib/format";
import { TIMEFRAMES, fetchCandles } from "../../lib/trade/tokens";
import { TokenIcon } from "./TokenPicker";

export default function MarketCard({ token, active }) {
  const toast = useToast();
  const [tf, setTf] = usePersistentState("levcal:chartTf.v1", "1h");
  const [chart, setChart] = useState({ key: "", mint: "", data: [], error: false });
  const key = `${token.mint}|${tf}`;

  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    const load = () => {
      if (document.hidden) return;
      fetchCandles(token.mint, tf)
        .then((data) => live && setChart({ key, mint: token.mint, data, error: false }))
        .catch(() => live && setChart((c) => (c.key === key ? c : { key, mint: token.mint, data: [], error: true })));
    };
    load();
    const id = setInterval(load, 20000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [key, token.mint, tf, active]);

  // Another timeframe keeps the old candles, dimmed; another token must not.
  const data = chart.mint === token.mint ? chart.data : [];
  const stale = chart.key !== key;
  const price = (!stale && data[data.length - 1]?.c) || token.price;
  const stats = [
    ["Market cap", token.mcap],
    ["Liquidity", token.liquidity],
    ["24h volume", token.volume24h],
  ];

  return (
    <section className="card marketCard" aria-label={`${token.symbol} market`}>
      <header className="marketHead">
        <TokenIcon token={token} size={34} />
        <div>
          <h3>
            {token.symbol} <span className="muted">{token.name}</span>
          </h3>
          <div className="marketPrice">
            {price ? `$${fmtPrice(price)}` : "—"} {token.change24h != null && <small className={signClass(token.change24h)}>{fmtPct(token.change24h)} 24h</small>}
          </div>
        </div>
        <Segmented size="sm" value={tf} onChange={setTf} options={TIMEFRAMES} />
      </header>
      {data.length > 1 ? (
        <CandleChart data={data} stale={stale} height={300} ariaLabel={`${token.symbol} price in US dollars, ${tf} candles`} />
      ) : (
        <div className="chartEmpty muted">{stale ? "Loading chart…" : chart.error ? "Chart unavailable right now" : "No chart for this token yet"}</div>
      )}
      <dl className="marketStats">
        {stats.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v ? `$${fmtCompact(v, 1)}` : "—"}</dd>
          </div>
        ))}
        <div>
          <dt>Holders</dt>
          <dd>{token.holders ? fmtCompact(token.holders, 1) : "—"}</dd>
        </div>
        <div>
          <dt>Address</dt>
          <dd>
            <button type="button" className="ghost tiny" title="Copy token address" onClick={() => navigator.clipboard?.writeText(token.mint).then(() => toast("Address copied"))}>
              {shortAddr(token.mint)}
            </button>
          </dd>
        </div>
      </dl>
    </section>
  );
}
