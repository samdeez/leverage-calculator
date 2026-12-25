import React, { useState } from "react";
import { Row } from "../../components/ui";
import { fmtPct, fmtPrice, fmtToken, fmtUsd } from "../../lib/format";
import { toNum } from "../../lib/trade/amounts";

/** What the best quote means, and how every source compared. */
export default function QuoteDetails({ best, ranked, tin, tout, amount, loading, onRefresh, solPrice }) {
  const [inverted, setInverted] = useState(false);
  const usable = ranked.filter((q) => q.state === "ready" || q.state === "quote");
  const out = (q) => toNum(q.out, tout.decimals);
  const rate = best ? out(best) / toNum(amount, tin.decimals) : null;
  const sol = (lamports) => {
    const n = toNum(lamports, 9);
    return `${fmtToken(n)} SOL${solPrice ? ` (${n * solPrice < 0.01 ? "<$0.01" : fmtUsd(n * solPrice)})` : ""}`;
  };

  return (
    <div className="quoteBox">
      {best && (
        <>
          <Row label="Rate">
            <button type="button" className="ghost tiny" onClick={() => setInverted((v) => !v)} title="Flip rate">
              {inverted ? `1 ${tout.symbol} = ${fmtPrice(1 / rate)} ${tin.symbol}` : `1 ${tin.symbol} = ${fmtPrice(rate)} ${tout.symbol}`}
            </button>
          </Row>
          <Row label="At least" title="If the price moves so you'd get less than this, the swap is cancelled">
            {fmtToken(toNum(best.minOut, tout.decimals))} {tout.symbol}
          </Row>
          {best.state === "ready" && <Row label="Network fee">{best.networkLamports > 0n ? sol(best.networkLamports) : "Free"}</Row>}
          {best.deposit > 0n && (
            <Row label="Account deposit" title="Solana holds this while you keep a token account. You get it back when the account is closed.">
              {sol(best.deposit)}
            </Row>
          )}
          <Row label="Route">
            {best.name}
            {best.route.filter((r) => r !== best.name).length > 0 && <span className="muted"> · {best.route.filter((r) => r !== best.name).slice(0, 4).join(", ")}</span>}
          </Row>
        </>
      )}
      <details className="sources" open>
        <summary>
          <span className={`syncDot dot ${loading ? "busy" : ""}`} /> {usable.length} of {Math.max(5, ranked.length)} sources
          <button type="button" className="ghost tiny" onClick={(e) => (e.preventDefault(), onRefresh())} aria-label="Refresh quotes">
            ↻
          </button>
        </summary>
        <ul>
          {ranked.map((q, i) => (
            <li key={q.id} className={q === best || (best && q.id === best.id) ? "best" : ""}>
              <span>{q.name}</span>
              {q.state === "failed" ? (
                <span className="muted">{q.reason}</span>
              ) : (
                <span>
                  {fmtToken(out(q))}
                  <small className={i === 0 ? "pos" : "muted"}>{q.state === "checking" ? "checking" : i === 0 ? "Best" : fmtPct((Number(q.out) / Number(ranked[0].out) - 1) * 100, { dp: 3 })}</small>
                </span>
              )}
            </li>
          ))}
        </ul>
      </details>
      {best?.state === "ready" && <p className="muted tiny safe">✓ Simulated: it only spends what you entered and pays at least the minimum.</p>}
    </div>
  );
}
