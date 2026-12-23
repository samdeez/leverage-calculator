import React, { useMemo, useState } from "react";
import LineChart from "../../components/charts/LineChart";
import { Card } from "../../components/ui";
import { edgeCurve, edgeNeeded, milestones, oneIn, playMany, probPct } from "../../lib/dream";
import { fmt, fmtCompact, fmtPct, fmtUsd } from "../../lib/format";
import { num } from "../../lib/math";

const RUNS = 500;
const money = (v) => (v >= 10000 ? `$${fmtCompact(v, v >= 1e6 ? 2 : 0)}` : fmtUsd(v, { dp: 0 }));
export const planName = (p) => (p.mode === "spot" ? "Spot" : `${p.L}x`);

/** Everything about the chosen plan: its recipe, milestones, sensitivity to skill, and a simulator. */
export default function PlanDetail({ plan, ctx, target, onOpen, anchor }) {
  const [sim, setSim] = useState(null);
  const shown = sim?.plan === plan ? sim : null;

  const steps = useMemo(() => milestones(plan, ctx, target), [plan, ctx, target]);
  const curve = useMemo(() => edgeCurve(plan, ctx), [plan, ctx]);
  const needs = useMemo(() => [0.1, 0.5].map((odds) => ({ odds, edge: edgeNeeded(plan, ctx, odds) })), [plan, ctx]);
  const ladder = useMemo(() => {
    const all = Array.from({ length: plan.k }, (_, i) => ({ win: i + 1, value: ctx.startEach * Math.pow(1 + plan.W, i + 1) }));
    return all.length <= 8 ? all : [...all.slice(0, 4), null, ...all.slice(-3)];
  }, [plan, ctx]);

  const hours = ctx.daysPerTrade * 24;
  const window = hours < 48 ? `${fmt(hours, 0)} hours` : `${fmt(ctx.daysPerTrade, 1)} days`;
  const run = shown && (shown.view === "best" ? shown.result.best : shown.result.typical);

  return (
    <div ref={anchor} className="anchor">
    <Card
      title={`${planName(plan)} plan · 1:${plan.rr}`}
      className="planDetail"
      actions={
        <button type="button" className="primary" onClick={() => onOpen(plan)}>
          Open in calculator
        </button>
      }
    >
      <ol className="recipe">
        <li>
          {ctx.attempts > 1 && (
            <>
              Split your money into <b>{ctx.attempts} tries</b> of {fmtUsd(ctx.startEach, { dp: 0 })}.{" "}
            </>
          )}
          Put <b>{fmt(plan.stake * 100, 0)}%</b> of the balance into each trade{plan.mode === "leverage" && <> at <b>{plan.L}x</b></>}.
        </li>
        <li>
          Take profit at <b className="pos">{fmtPct(plan.a * 100)}</b>,{" "}
          {plan.liquidationStop && plan.L > 1 ? (
            <>
              with no stop: liquidation at <b className="neg">−{fmt(plan.b * 100, 1)}%</b> is the stop
            </>
          ) : (
            <>
              stop at <b className="neg">−{fmt(plan.b * 100, 2)}%</b>
            </>
          )}
          , close after {window} if neither hits.
        </li>
        <li>
          A win grows the balance <b className="pos">{fmtPct(plan.W * 100, { dp: 1 })}</b>, a loss costs <b className="neg">{fmt(plan.Lo * 100, 1)}%</b>.{" "}
          <b>{plan.k} wins</b> with no loss get you there
          {plan.Lo >= 1 ? ", and one loss ends it" : `; each loss takes about ${fmt(-Math.log(1 - plan.Lo) / Math.log(1 + plan.W), 1)} more wins to make up`}. You have {ctx.trades} trades
          {ctx.attempts > 1 ? " per try" : ""}.
        </li>
      </ol>

      <div className="detailGrid">
        <div>
          <h4>How far it gets you</h4>
          {steps.map((m) => (
            <div key={m.value} className="oddsBar">
              <span>{money(m.value)}</span>
              <span className="shareBar">
                <i style={{ width: `${Math.max(0.5, m.reach * 100)}%` }} />
              </span>
              <b title={oneIn(m.reach)}>{probPct(m.reach)}</b>
            </div>
          ))}
          <p className="muted tiny">Chance of touching each amount if you keep playing the plan.</p>
        </div>

        <div>
          <h4>Balance after each win in a row</h4>
          <div className="ladder">
            {ladder.map((x, i) =>
              x ? (
                <span key={x.win} className="chip">
                  <span className="muted">{x.win}</span> {money(x.value)}
                </span>
              ) : (
                <span key={`gap${i}`} className="muted">
                  …
                </span>
              )
            )}
          </div>
          <p className="muted tiny">
            Win rate {fmt(plan.pWin * 100, 1)}% · {probPct(plan.pExit)} of trades finish in time · {probPct(plan.bust)} chance of going bust.
          </p>
        </div>

        <div>
          <h4>What more skill is worth</h4>
          <LineChart
            data={curve}
            height={150}
            ariaLabel="Odds of reaching the target by edge"
            markers={[{ x: Math.max(0, ctx.edge), label: "you" }]}
            formatX={(x, axis) => (axis ? `+${fmt(x, 0)}` : `edge +${fmt(x, 0)}`)}
            formatY={(y) => probPct(Math.max(0, y))}
          />
          <p className="muted tiny">
            {needs.map(({ odds, edge }) => (
              <span key={odds} className="need">
                {fmt(odds * 100, 0)}% odds need {edge == null ? "more than a +30 edge" : `a ${edge > 0 ? "+" : ""}${fmt(edge, 1)} edge`}.{" "}
              </span>
            ))}
          </p>
        </div>

        <div>
          <h4 className="simHead">
            Play it out
            <button type="button" onClick={() => setSim({ plan, view: "typical", result: playMany(plan, ctx, RUNS) })}>
              {shown ? "Play again" : `Play ${RUNS} times`}
            </button>
          </h4>
          {shown ? (
            <>
              <div className="simCounts">
                <span className="pos">{shown.result.reach} made it</span>
                <span className="neg">{shown.result.bust} went bust</span>
                <span className="muted">{shown.result.alive} ran out of trades</span>
              </div>
              <LineChart
                data={run.path.map((x) => ({ x: x.x, y: Math.log10(Math.max(1, x.y)) }))}
                height={130}
                color={run.result === "reach" ? "var(--pos)" : run.result === "bust" ? "var(--neg)" : "var(--accent)"}
                ariaLabel="Balance over one simulated run"
                formatX={(x, axis) => (axis ? `#${fmt(x, 0)}` : `after trade ${fmt(x, 0)}`)}
                formatY={(y) => money(Math.pow(10, y))}
              />
              <div className="simCounts">
                {["typical", "best"].map((v) => (
                  <button key={v} type="button" className={`ghost tiny ${shown.view === v ? "on" : ""}`} onClick={() => setSim({ ...shown, view: v })}>
                    {v} run
                  </button>
                ))}
              </div>
            </>
          ) : (
            <p className="muted small">Simulate {RUNS} people following this plan{ctx.attempts > 1 ? " (one try each)" : ""} and see where they end up.</p>
          )}
        </div>
      </div>
    </Card>
    </div>
  );
}
