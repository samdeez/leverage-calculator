import React, { useDeferredValue, useMemo } from "react";
import NumberField from "../../components/NumberField";
import { Card, Field } from "../../components/ui";
import { useLivePrice } from "../../hooks/useLivePrice";
import { usePersistentState } from "../../hooks/usePersistentState";
import { MAX_TRADES, dreamPlans, oneIn, probPct } from "../../lib/dream";
import { fmt, fmtCompact, fmtPct } from "../../lib/format";
import { num, priceDecimals, toNumStr } from "../../lib/math";

const DEFAULTS = { start: "1000", target: "1000000", days: "365", trades: "100", edge: "0", fee: "0.1", vol: "4" };
const REALISM = {
  routine: { cls: "pos", tip: "Normal daily swings cover this move" },
  plausible: { cls: "", tip: "A decent move, seen regularly" },
  stretch: { cls: "warn", tip: "A big move for the time available" },
  unrealistic: { cls: "neg", tip: "Far beyond normal volatility in the time per trade" },
};

export default function Dream({ openCalc }) {
  const [s, setS] = usePersistentState("levcal:dream.v1", DEFAULTS);
  const patch = (p) => setS((c) => ({ ...c, ...p }));
  const sol = useLivePrice("SOL");
  // Plans take up to a few hundred ms at large trade counts: compute off the typing path.
  const inputs = useDeferredValue(s);
  const stale = inputs !== s;

  const result = useMemo(
    () =>
      num(inputs.start) > 0 && num(inputs.target) > num(inputs.start) && num(inputs.trades) >= 1
        ? dreamPlans({
            start: inputs.start,
            target: inputs.target,
            days: inputs.days,
            trades: inputs.trades,
            edge: inputs.edge,
            feePct: inputs.fee,
            dailyVolPct: inputs.vol,
          })
        : null,
    [inputs]
  );

  const plans = result ? [...result.spot.map((p) => ({ ...p, mode: "spot" })), ...result.leverage.map((p) => ({ ...p, mode: "leverage" }))] : [];
  const best = plans.reduce((b, p) => (!b || p.reach > b.reach ? p : b), null);
  const maxOdds = Math.max(1e-12, ...plans.map((p) => p.reach));

  const open = (p) => {
    const price = sol?.price || 0;
    const base = {
      asset: "SOL",
      invest: String(num(s.start)),
      trades: String(p.k),
      fee: String(num(s.fee)),
      ...(price ? { entry: toNumStr(price, priceDecimals(price)), exit: toNumStr(price * (1 + p.a), priceDecimals(price)) } : { pct: toNumStr(p.a * 100, 4) }),
    };
    if (p.mode === "spot") openCalc("spot", base);
    else {
      // The dream model has no funding cost; send the plan's real time window instead of the calculator's defaults.
      const hours = Math.max(1, Math.round((num(s.days) / Math.max(1, num(s.trades))) * 24));
      openCalc("leverage", { ...base, side: "long", leverage: String(p.L), funding: "0", hours: String(hours), mmr: "0.5" });
    }
  };

  return (
    <div className="dream">
      <div className="container">
        <div className="insidecol" data-fieldgroup>
          <h2 className="colTitle">dream it:</h2>
          <hr />
          <Field label="Start with:" suffix="$">
            <NumberField value={s.start} onChange={(v) => patch({ start: v })} step={100} aria-label="Start capital" />
          </Field>
          <Field label="Reach:" suffix="$">
            <NumberField value={s.target} onChange={(v) => patch({ target: v })} step={100000} aria-label="Target" />
          </Field>
          <Field label="In days:" suffix="d">
            <NumberField value={s.days} onChange={(v) => patch({ days: v })} step={30} min={1} decimalScale={0} aria-label="Days" />
          </Field>
          <Field label="Using trades:" suffix="#">
            <NumberField value={s.trades} onChange={(v) => patch({ trades: v })} step={10} min={1} max={MAX_TRADES} decimalScale={0} aria-label="Trades" />
          </Field>
          <Field label="Your edge:" suffix="%" hint={<span className="muted tiny" title="Win-rate points above a coin flip. 0 = no skill; +5 = winning 55% of 1:1 trades">?</span>}>
            <NumberField value={s.edge} onChange={(v) => patch({ edge: v })} step={1} min={-20} max={30} allowNegative aria-label="Edge" />
          </Field>
          <Field label="Fees (round trip):" suffix="%">
            <NumberField value={s.fee} onChange={(v) => patch({ fee: v })} step={0.05} aria-label="Fees" />
          </Field>
          <Field label="Daily volatility:" suffix="%" hint={<span className="muted tiny" title="Typical daily price swing of what you trade. SOL is often 3–6%.">?</span>}>
            <NumberField value={s.vol} onChange={(v) => patch({ vol: v })} step={0.5} min={0.1} aria-label="Daily volatility" />
          </Field>
          <div className="presetRow">
            {[
              ["$100 → $1M", { start: "100", target: "1000000" }],
              ["$1k → $1M", { start: "1000", target: "1000000" }],
              ["$10k → $1M", { start: "10000", target: "1000000" }],
              ["1 year · 100 trades", { days: "365", trades: "100" }],
              ["90 days · 300 trades", { days: "90", trades: "300" }],
            ].map(([label, p]) => (
              <button key={label} type="button" className="ghost tiny chipBtn" onClick={() => patch(p)}>
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="insidecol">
          <p className="outputLabel">What it takes:</p>
          {result ? (
            <>
              <div className="resultgrid hero">
                <div className="heroPnl">
                  <span className="heroNum">{fmtCompact(result.req.multiple, 1)}x</span>
                  <span className="muted tiny"> your money</span>
                </div>
                <div className="heroRoi">
                  {fmtPct(result.req.perTrade * 100)} <span className="muted tiny">every trade, compounded ×{fmt(num(s.trades), 0)}</span>
                </div>
                <div className="equityLine small">
                  <span className="dim">{fmtPct(result.req.perDay * 100)}</span>
                  <span className="muted tiny">every day for {fmt(num(s.days), 0)} days</span>
                </div>
              </div>
              <div className="statGrid">
                <div className="row">
                  <span className="rowLabel">Trades per day</span>
                  <span className="rowValue">{fmt(num(s.trades) / Math.max(1, num(s.days)), 2)}</span>
                </div>
                <div className="row" title="With no edge, markets are a fair game: no strategy or leverage can beat these odds">
                  <span className="rowLabel">Best odds with no edge</span>
                  <span className="rowValue">{probPct(result.req.noEdgeCeiling)}</span>
                </div>
                <div className="row">
                  <span className="rowLabel">Best plan below</span>
                  <span className="rowValue pos">{best ? `${probPct(best.reach)} · ${best.mode === "spot" ? "Spot" : `${best.L}x`}` : "—"}</span>
                </div>
                <div className="row" title={`Win all ${s.trades} trades at ${fmtPct(result.req.perTrade * 100)} each`}>
                  <span className="rowLabel">Perfect streak</span>
                  <span className="rowValue neg">{oneIn(result.streak.reach)}</span>
                </div>
              </div>
              <div className="note small">
                <p>- Don't get greedy! Probabilities assume a price with no trend; your edge shifts them.</p>
                <p>- Every plan compounds the whole stack, so one bad run resets it. Stick to the plan.</p>
              </div>
            </>
          ) : (
            <div className="chartEmpty" style={{ height: 120 }}>Enter a start amount below the target and at least 1 trade</div>
          )}
        </div>
      </div>

      {result && (
        <div className={`dreamPlans ${stale ? "stale" : ""}`}>
          <PlanTable title="Spot dreams" subtitle="no leverage · best sizing per risk:reward" plans={result.spot.map((p) => ({ ...p, mode: "spot" }))} trades={num(s.trades)} maxOdds={maxOdds} onOpen={open} best={best} />
          <PlanTable title="Leverage dreams" subtitle="best plan per leverage · long" plans={result.leverage.map((p) => ({ ...p, mode: "leverage" }))} trades={num(s.trades)} maxOdds={maxOdds} onOpen={open} best={best} />

          <Card title="How to read this">
            <ul className="ideaPoints small muted">
              <li>
                Each plan sizes its take-profit so a set number of <b>winning trades</b> reaches the target. The stop follows its
                risk:reward; with leverage, a stop past liquidation means a loss wipes the account.
              </li>
              <li>
                <b>Odds</b> are exact for that recipe within your trade budget: win rate = stop ÷ (target + stop) for a price with no
                trend, plus your edge.
              </li>
              <li>
                <b>In time</b>: each trade gets {fmt(Math.max(1 / 24, num(s.days) / Math.max(1, num(s.trades))), 2)} days (days ÷
                trades). A move far beyond normal volatility rarely happens in that window; such trades time out flat and burn budget,
                which is why giant single-trade moonshots score near zero.
              </li>
              <li>
                <b>Realism</b> compares the move each trade needs with normal volatility over the time per trade (
                {fmt(Math.max(1 / 24, num(s.days) / Math.max(1, num(s.trades))), 2)} days). "Unrealistic" plans need moves far beyond
                typical swings.
              </li>
              <li>
                Without an edge, no plan beats {probPct(result.req.noEdgeCeiling)} (start ÷ target); fees push every plan lower.
                Leverage doesn't change that ceiling: it trades higher payoffs for faster wipe-outs.
              </li>
            </ul>
          </Card>
        </div>
      )}
    </div>
  );
}

function PlanTable({ title, subtitle, plans, trades, maxOdds, onOpen, best }) {
  const bar = (p) => {
    // Log scale so 1e-9 and 1e-2 are both visible.
    if (p <= 0) return 0;
    const min = 1e-12;
    return Math.max(2, (Math.log10(Math.max(p, min)) - Math.log10(min)) / (Math.log10(maxOdds) - Math.log10(min)) * 100);
  };
  return (
    <Card title={title} actions={<span className="muted tiny">{subtitle}</span>}>
      <div className="tableScroll">
        <table className="table compactTable dreamTable">
          <thead>
            <tr>
              <th>Plan</th>
              <th title="Price move to take profit">Take profit</th>
              <th title="Price move to the stop">Stop</th>
              <th title="Winning trades needed to reach the target">Wins needed</th>
              <th title="Chance each trade hits its take-profit or stop within its time window (otherwise it times out flat)">In time</th>
              <th title="Win rate among trades that resolve, including your edge">Win rate</th>
              <th>Odds of $ target</th>
              <th title="Chance of losing 95%+ or being liquidated first">Bust</th>
              <th>Realism</th>
              <th aria-label="open" />
            </tr>
          </thead>
          <tbody>
            {plans.map((p) => {
              const r = REALISM[p.realism.label];
              const isBest = best && best.mode === p.mode && best.L === p.L && best.rr === p.rr && best.k === p.k;
              return (
                <tr key={`${p.mode}-${p.L}-${p.rr}`} className={isBest ? "current" : ""}>
                  <td>
                    <b>{p.mode === "spot" ? "Spot" : `${p.L}x`}</b> <span className="muted tiny">1:{p.rr}</span>
                    {isBest && <span className="badge pos">BEST</span>}
                  </td>
                  <td className="pos">{fmtPct(p.a * 100, { dp: p.a < 0.1 ? 2 : 1 })}</td>
                  <td className="neg">{p.liquidationStop && p.L > 1 ? <span title="Stop sits past liquidation: a loss wipes the account">liq.</span> : `-${(p.b * 100).toFixed(p.b < 0.1 ? 2 : 1)}%`}</td>
                  <td>
                    {p.k} <span className="muted tiny">/ {trades}</span>
                  </td>
                  <td className={p.pExit < 0.2 ? "neg" : p.pExit < 0.5 ? "warn" : ""}>{probPct(p.pExit)}</td>
                  <td>{(p.pWin * 100).toFixed(1)}%</td>
                  <td>
                    <div className="oddsCell">
                      <b>{probPct(p.reach)}</b>
                      <span className="muted tiny">{oneIn(p.reach)}</span>
                    </div>
                    <div className="shareBar">
                      <i style={{ width: `${bar(p.reach)}%` }} />
                    </div>
                  </td>
                  <td className="neg">{probPct(p.bust)}</td>
                  <td>
                    <span className={`badge ${r.cls}`} title={`${r.tip} (${p.realism.sigmas.toFixed(1)}× a typical move)`}>
                      {p.realism.label}
                    </span>
                  </td>
                  <td>
                    <button type="button" className="ghost tiny" onClick={() => onOpen(p)} title="Open this plan in the calculator">
                      plan
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted tiny">
        Sizing assumes all-in compounding. Win rate includes your edge; odds count reaching the target at any point within the
        trade budget.
      </p>
    </Card>
  );
}

