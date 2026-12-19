import React, { useMemo } from "react";
import LineChart from "../../components/charts/LineChart";
import NumberField from "../../components/NumberField";
import { Card, Private } from "../../components/ui";
import { fmt, fmtCompact, fmtPct, fmtPrice, fmtToken, fmtUsd, signClass } from "../../lib/format";
import { SCENARIO_MOVES, num, priceFromPct } from "../../lib/math";
import { runCalc } from "./config";

/** P&L as a function of exit price. Click or drag on the chart to set the exit. */
export function PayoffCard({ mode, s, r, onPick }) {
  const entry = num(s.entry);
  const exit = num(s.exit);
  const lev = mode === "leverage" ? Math.max(1, num(s.leverage)) : 1;

  const { data, domain } = useMemo(() => {
    if (!entry || !num(s.invest)) return { data: [], domain: null };
    // Show a window that covers the planned exit and (for leverage) liquidation.
    let span = entry * Math.min(0.6, Math.max(0.05, 1.6 / lev));
    if (exit) span = Math.max(span, Math.abs(exit - entry) * 1.35);
    const lo = Math.max(0, entry - span);
    const hi = entry + span;
    const pts = [];
    const n = 160;
    for (let i = 0; i <= n; i++) {
      const x = lo + ((hi - lo) * i) / n;
      pts.push({ x, y: runCalc(mode, s, x).pnl });
    }
    return { data: pts, domain: [lo, hi] };
  }, [mode, s, entry, exit, lev]);

  const markers = [
    { x: entry, label: "Entry", tone: "entry" },
    exit ? { x: exit, label: "Exit", tone: "exit" } : null,
    r.breakEven ? { x: r.breakEven, label: "BE", tone: "be" } : null,
    mode === "leverage" && r.liq ? { x: r.liq, label: "Liq", tone: "liq" } : null,
  ].filter(Boolean);

  return (
    <Card title="P&L vs exit price" actions={<span className="muted tiny">click / drag to set exit</span>}>
      <LineChart
        data={data}
        xDomain={domain}
        height={220}
        baseline={0}
        markers={markers}
        onPick={onPick}
        ariaLabel="Profit and loss by exit price"
        emptyText="Enter an amount and entry price"
        formatX={(x) => `$${fmtPrice(x)}`}
        formatY={(y, axis) => (axis ? fmtCompact(y, 1) : fmtUsd(y, { sign: true }))}
        tooltip={(p) => (
          <>
            <b className={signClass(p.y)}>{fmtUsd(p.y, { sign: true })}</b>
            <span>
              exit ${fmtPrice(p.x)} · {fmtPct(((p.x - entry) / entry) * 100)}
            </span>
          </>
        )}
      />
    </Card>
  );
}

/** What-if table. Click a row to apply that % move. */
export function ScenarioCard({ mode, s, onPick }) {
  const entry = num(s.entry);
  const current = num(s.pct);
  const rows = useMemo(
    () =>
      SCENARIO_MOVES.map((m) => {
        const price = priceFromPct(entry, m);
        const res = runCalc(mode, s, price);
        return { m, price, ...res };
      }),
    [mode, s, entry]
  );
  const nearest = SCENARIO_MOVES.reduce((a, b) => (Math.abs(b - current) < Math.abs(a - current) ? b : a));

  return (
    <Card title="Scenarios" actions={<span className="muted tiny">click a row</span>}>
      <table className="table scenario">
        <thead>
          <tr>
            <th>Move</th>
            <th>Price</th>
            <th>P&L</th>
            <th>ROI</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.m}
              className={`${row.m === nearest && s.pct !== "" ? "current" : ""} ${row.liquidated ? "liq" : ""}`}
              onClick={() => onPick(row.m)}
              tabIndex={0}
              onKeyDown={(e) => e.key === "Enter" && onPick(row.m)}
            >
              <td className={signClass(row.m)}>{fmtPct(row.m, { dp: 0 })}</td>
              <td>{entry ? `$${fmtPrice(row.price)}` : "—"}</td>
              <td className={signClass(row.pnl)}>
                <Private>{fmtUsd(row.pnl, { sign: true })}</Private>
                {row.liquidated && <span className="badge neg">LIQ</span>}
              </td>
              <td className={signClass(row.roi)}>{fmtPct(row.roi, { dp: 1 })}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

/**
 * Compound growth. Spot repeats the price move; leverage repeats the whole
 * trade's ROI on collateral (fees and funding included).
 */
export function CompoundCard({ trades: tradesRaw, pct, label, comp, local, wiped }) {
  const trades = Math.floor(num(tradesRaw));
  return (
    <>
      <p className="outputLabel">Compounding:</p>
      <div className="resultgrid compound">
        <div className="muted">
          profit after <span className="bright big">{fmt(trades, 0)}</span> compound trades at{" "}
          <span className={signClass(pct)}>{fmtPct(pct)}</span> {label}:
        </div>
        <div className="gold big">
          <Private>{fmtUsd(comp.profit, { dp: 0 })}</Private>
          <span className="muted small"> ({fmt(comp.multiple, 2)}x)</span>
        </div>
        {wiped && <div className="neg small">A liquidation wipes the collateral: compounding stops at zero.</div>}
        {local && (
          <div className="muted">
            <Private>{local(comp.profit)}</Private>
          </div>
        )}
        {trades > 1 && (
          <LineChart
            data={comp.series}
            height={140}
            color="var(--gold)"
            ariaLabel="Equity over compound trades"
            formatX={(x, axis) => (axis ? `#${fmt(x, 0)}` : `after trade ${fmt(x, 0)}`)}
            formatY={(y, axis) => (axis ? fmtCompact(y, 1) : fmtUsd(y))}
          />
        )}
      </div>
    </>
  );
}

/** DCA ladder: split the buy into orders stepping down from the entry. */
export function DcaCard({ s, dca, patch }) {
  const entry = num(s.entry);
  const hasExit = num(s.exit) > 0;
  const n = dca.rows.length;
  return (
    <Card
      title="DCA ladder"
      className="dcaCard"
      actions={<span className="muted tiny">splits the buy amount into orders below the buy price</span>}
    >
      <div className="dcaInputs" data-fieldgroup>
        <label>
          <span className="muted tiny">Orders</span>
          <NumberField value={s.dcaOrders} onChange={(v) => patch({ dcaOrders: v })} step={1} min={1} max={50} decimalScale={0} aria-label="DCA orders" />
        </label>
        <label>
          <span className="muted tiny">Step down %</span>
          <NumberField value={s.dcaStep} onChange={(v) => patch({ dcaStep: v })} step={0.5} max={50} aria-label="DCA step percent" />
        </label>
        <label>
          <span className="muted tiny">Size × per order</span>
          <NumberField value={s.dcaScale} onChange={(v) => patch({ dcaScale: v })} step={0.1} min={0.1} max={5} aria-label="DCA size multiplier" />
        </label>
      </div>

      {!entry || !num(s.invest) ? (
        <div className="chartEmpty" style={{ height: 80 }}>Enter a buy amount and buy price</div>
      ) : (
        <>
          <div className="historyStats">
            <span>
              <span className="muted tiny">Avg entry </span>
              <b>${fmtPrice(dca.avg)}</b> <span className="muted tiny">({fmtPct(((dca.avg - entry) / entry) * 100)})</span>
            </span>
            <span>
              <span className="muted tiny">Tokens </span>
              {fmtToken(dca.qty)} {s.asset}
            </span>
            <span>
              <span className="muted tiny">Lowest order </span>${fmtPrice(dca.lowest)}
            </span>
            <span>
              <span className="muted tiny">Break-even </span>${fmtPrice(dca.breakEven)}
            </span>
            {hasExit && (
              <span title="All orders filled, sold at the sell price — compared with buying everything at the buy price">
                <span className="muted tiny">P&L if all fill </span>
                <b className={signClass(dca.pnl)}>
                  <Private>{fmtUsd(dca.pnl, { sign: true })}</Private>
                </b>{" "}
                <span className={`tiny ${signClass(dca.edge)}`}>({fmtUsd(dca.edge, { sign: true })} vs lump sum)</span>
              </span>
            )}
          </div>
          <div className="tableScroll">
            <table className="table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Price</th>
                  <th>Drop</th>
                  <th>Amount</th>
                  <th>Tokens</th>
                  <th>Avg entry</th>
                  {hasExit && <th>P&L if filled to here</th>}
                </tr>
              </thead>
              <tbody>
                {dca.rows.map((r) => (
                  <tr key={r.i}>
                    <td className="muted">{r.i}</td>
                    <td>${fmtPrice(r.price)}</td>
                    <td className={signClass(r.drop)}>{r.i === 1 ? "—" : fmtPct(r.drop, { dp: 1 })}</td>
                    <td>
                      <Private>{fmtUsd(r.amount)}</Private>
                    </td>
                    <td>{fmtToken(r.qty)}</td>
                    <td>${fmtPrice(r.avg)}</td>
                    {hasExit && (
                      <td className={signClass(r.pnl)}>
                        <Private>{fmtUsd(r.pnl, { sign: true })}</Private> <span className="muted tiny">{fmtPct(r.roi, { dp: 1 })}</span>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {n < Math.floor(num(s.dcaOrders)) && <p className="warn tiny">Some orders would fall below $0 and were dropped — lower the step.</p>}
        </>
      )}
    </Card>
  );
}
