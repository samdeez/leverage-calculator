import React, { useMemo, useRef, useState } from "react";
import NumberField from "../../components/NumberField";
import { Card, Field, Segmented } from "../../components/ui";
import { useLivePrice } from "../../hooks/useLivePrice";
import { usePersistentState } from "../../hooks/usePersistentState";
import { LEVERAGES, MAX_ATTEMPTS, MAX_TRADES, monthsToTarget, oneIn, probPct } from "../../lib/dream";
import { fmt, fmtCompact, fmtPct } from "../../lib/format";
import { num, priceDecimals, toNumStr } from "../../lib/math";
import PlanDetail, { planName } from "./PlanDetail";
import { useDreamPlans } from "./useDreamPlans";

const DEFAULTS = {
  start: "1000",
  target: "1000000",
  days: "365",
  trades: "100",
  edge: "0",
  stake: "100",
  attempts: "1",
  maxBust: "100",
  maxLev: "100",
  fee: "0.1",
  funding: "0.00125",
  vol: "4",
  monthly: "200",
};

/** Risk profiles set how much is staked, how high leverage goes and how much bust risk is acceptable. */
const PROFILES = {
  yolo: { label: "All-in", stake: "100", maxBust: "100", maxLev: "100" },
  balanced: { label: "Balanced", stake: "50", maxBust: "90", maxLev: "20" },
  careful: { label: "Careful", stake: "25", maxBust: "50", maxLev: "10" },
};
const VOLS = [
  ["BTC", "2.5"],
  ["SOL", "4"],
  ["Altcoin", "7"],
  ["Memecoin", "15"],
];
const STARTS = ["100", "1000", "10000"];
const PACES = [
  ["1 year · 100 trades", { days: "365", trades: "100" }],
  ["90 days · 300 trades", { days: "90", trades: "300" }],
  ["3 years · 500 trades", { days: "1095", trades: "500" }],
];
const REALISM = {
  routine: { cls: "pos", tip: "Normal swings cover this move" },
  plausible: { cls: "", tip: "A decent move, seen regularly" },
  stretch: { cls: "warn", tip: "A big move for the time available" },
  unrealistic: { cls: "neg", tip: "Far beyond normal volatility in the time per trade" },
};
const planKey = (p) => `${p.mode}-${p.L}-${p.mode === "spot" ? p.rr : ""}`;

export default function Dream({ openCalc }) {
  const [s, setS] = usePersistentState("levcal:dream.v1", DEFAULTS);
  const [show, setShow] = useState("all");
  const [picked, setPicked] = useState(null);
  const patch = (p) => setS((c) => ({ ...c, ...p }));
  const sol = useLivePrice("SOL");
  const detail = useRef(null);
  const pick = (p) => {
    setPicked(planKey(p));
    // On a phone the details sit below the whole list, so bring them up.
    if (window.matchMedia?.("(max-width: 720px)").matches) requestAnimationFrame(() => detail.current?.scrollIntoView({ behavior: "smooth" }));
  };

  const valid = num(s.start) > 0 && num(s.target) > num(s.start) && num(s.trades) >= 1 && num(s.days) > 0;
  const inputs = useMemo(
    () =>
      valid
        ? {
            start: num(s.start),
            target: num(s.target),
            days: num(s.days),
            trades: num(s.trades),
            edge: num(s.edge),
            feePct: num(s.fee),
            fundingPct: num(s.funding),
            dailyVolPct: num(s.vol) || 4,
            stake: num(s.stake) || 100,
            attempts: num(s.attempts) || 1,
            maxBustPct: num(s.maxBust) || 100,
            maxLeverage: num(s.maxLev) || 1,
          }
        : null,
    [valid, s]
  );
  const { result, busy } = useDreamPlans(inputs);

  const plans = useMemo(() => (result ? [...result.spot, ...result.leverage] : []), [result]);
  const best = plans.reduce((b, p) => (!b || p.reach > b.reach ? p : b), null);
  const visible = plans.filter((p) => show === "all" || p.mode === show).sort((a, b) => b.reach - a.reach);
  const selected = visible.find((p) => planKey(p) === picked) || visible[0];
  const profile = Object.keys(PROFILES).find((k) => ["stake", "maxBust", "maxLev"].every((f) => PROFILES[k][f] === s[f])) || "custom";

  const open = (p) => {
    const price = sol?.price || 0;
    const allIn = p.stake >= 0.999;
    const calc = {
      asset: "SOL",
      invest: toNumStr(result.ctx.startEach * p.stake, 2),
      // The calculator compounds the whole amount, which only matches an all-in plan.
      trades: allIn ? String(p.k) : "1",
      fee: String(num(s.fee)),
      ...(price ? { entry: toNumStr(price, priceDecimals(price)), exit: toNumStr(price * (1 + p.a), priceDecimals(price)) } : { pct: toNumStr(p.a * 100, 4) }),
    };
    if (p.mode === "spot") openCalc("spot", calc);
    else openCalc("leverage", { ...calc, side: "long", leverage: String(p.L), funding: String(num(s.funding)), hours: String(Math.max(1, Math.round(result.ctx.daysPerTrade * 24))), mmr: "0.5" });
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
          <Field label="Your edge:" suffix="%">
            <NumberField value={s.edge} onChange={(v) => patch({ edge: v })} step={1} min={-20} max={30} allowNegative aria-label="Edge" />
          </Field>
          <p className="fieldNote muted tiny">Win-rate points above a coin flip: 0 = no skill, +5 = winning 55% of 1:1 trades.</p>

          <div className="presetRow">
            {STARTS.map((v) => (
              <button key={v} type="button" className={`ghost tiny chipBtn ${s.start === v ? "on" : ""}`} onClick={() => patch({ start: v })}>
                ${fmtCompact(num(v), 0)}
              </button>
            ))}
            {PACES.map(([label, p]) => (
              <button key={label} type="button" className={`ghost tiny chipBtn ${s.days === p.days && s.trades === p.trades ? "on" : ""}`} onClick={() => patch(p)}>
                {label}
              </button>
            ))}
          </div>

          <div className="profileRow">
            <span className="muted small">Risk profile</span>
            <Segmented value={profile} onChange={(k) => patch({ stake: PROFILES[k].stake, maxBust: PROFILES[k].maxBust, maxLev: PROFILES[k].maxLev })} options={Object.entries(PROFILES).map(([value, x]) => ({ value, label: x.label }))} />
          </div>

          <details className="moreOptions">
            <summary>
              More options{" "}
              <span className="muted tiny">
                {fmt(num(s.stake), 0)}% per trade · {fmt(num(s.attempts) || 1, 0)} {num(s.attempts) > 1 ? "tries" : "try"} · up to {s.maxLev}x · bust ≤ {fmt(num(s.maxBust), 0)}%
              </span>
            </summary>
            <Field label="Stake per trade:" suffix="%">
              <NumberField value={s.stake} onChange={(v) => patch({ stake: v })} step={5} min={1} max={100} aria-label="Stake per trade" />
            </Field>
            <Field label="Split into tries:" suffix="#">
              <NumberField value={s.attempts} onChange={(v) => patch({ attempts: v })} step={1} min={1} max={MAX_ATTEMPTS} decimalScale={0} aria-label="Attempts" />
            </Field>
            <Field label="Max bust risk:" suffix="%">
              <NumberField value={s.maxBust} onChange={(v) => patch({ maxBust: v })} step={5} min={1} max={100} aria-label="Maximum bust risk" />
            </Field>
            <Field label="Max leverage:" suffix="">
              <select className="input" value={s.maxLev} onChange={(e) => patch({ maxLev: e.target.value })} aria-label="Maximum leverage">
                {LEVERAGES.map((L) => (
                  <option key={L} value={String(L)}>
                    {L}x
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Fees (round trip):" suffix="%">
              <NumberField value={s.fee} onChange={(v) => patch({ fee: v })} step={0.05} aria-label="Fees" />
            </Field>
            <Field label="Funding per hour:" suffix="%">
              <NumberField value={s.funding} onChange={(v) => patch({ funding: v })} step={0.001} aria-label="Funding per hour" />
            </Field>
            <Field label="Daily volatility:" suffix="%">
              <NumberField value={s.vol} onChange={(v) => patch({ vol: v })} step={0.5} min={0.1} aria-label="Daily volatility" />
            </Field>
            <div className="presetRow">
              {VOLS.map(([label, vol]) => (
                <button key={label} type="button" className={`ghost tiny chipBtn ${s.vol === vol ? "on" : ""}`} onClick={() => patch({ vol })}>
                  {label} ~{vol}%
                </button>
              ))}
            </div>
          </details>
        </div>

        <div className={`insidecol ${busy ? "stale" : ""}`}>
          <p className="outputLabel">What it takes:</p>
          {!valid ? (
            <div className="chartEmpty" style={{ height: 120 }}>Enter a start amount below the target and at least 1 trade</div>
          ) : !result ? (
            <div className="chartEmpty" style={{ height: 120 }}>Working out plans…</div>
          ) : (
            <>
              <div className="resultgrid hero">
                <div className="heroPnl">
                  <span className="heroNum">{fmtCompact(result.req.multiple, 1)}x</span>
                  <span className="muted tiny"> your money</span>
                </div>
                <div className="heroRoi">
                  {fmtPct(result.req.perTrade * 100)} <span className="muted tiny">every trade</span>
                  <span className="muted">or</span>
                  {fmtPct(result.req.perDay * 100)} <span className="muted tiny">every day</span>
                </div>
                <hr className="solid" />
                {best ? (
                  <div className="bestOdds">
                    <span className="muted small">Your best odds</span>
                    <b>{probPct(best.reach)}</b>
                    <span className="muted small">
                      {oneIn(best.reach)} · {planName(best)}, {best.k} wins of {fmtPct(best.a * 100, { dp: 1 })}
                    </span>
                  </div>
                ) : (
                  <div className="warn small">No plan stays under a {fmt(num(s.maxBust), 0)}% bust risk. Raise the limit, stake less per trade or allow less leverage.</div>
                )}
              </div>
              <div className="statGrid">
                <div className="row" title="With no edge, markets are a fair game: no strategy or leverage can beat start ÷ target">
                  <span className="rowLabel">Ceiling without edge</span>
                  <span className="rowValue">{probPct(result.req.noEdgeCeiling)}</span>
                </div>
                <div className="row" title={`Winning every one of ${result.ctx.trades} spot trades in a row`}>
                  <span className="rowLabel">Perfect streak</span>
                  <span className="rowValue">{oneIn(result.streak.reach)}</span>
                </div>
                <div className="row">
                  <span className="rowLabel">Time per trade</span>
                  <span className="rowValue">{result.ctx.daysPerTrade < 2 ? `${fmt(result.ctx.daysPerTrade * 24, 0)}h` : `${fmt(result.ctx.daysPerTrade, 1)}d`}</span>
                </div>
                <div className="row">
                  <span className="rowLabel">Trades per day</span>
                  <span className="rowValue">{fmt(1 / result.ctx.daysPerTrade, 2)}</span>
                </div>
              </div>
              <SlowPath s={s} patch={patch} />
            </>
          )}
        </div>
      </div>

      {result && valid && (
        <div className={`dreamPlans ${busy ? "stale" : ""}`}>
          <Card
            title="Plans"
            actions={
              <Segmented
                size="sm"
                value={show}
                onChange={setShow}
                options={[
                  { value: "all", label: "All" },
                  { value: "spot", label: "Spot" },
                  { value: "leverage", label: "Leverage" },
                ]}
              />
            }
          >
            <div className="planGrid">
              {visible.map((p) => (
                <PlanCard key={planKey(p)} plan={p} best={p === best} selected={p === selected} onSelect={() => pick(p)} />
              ))}
              {!visible.length && <p className="muted small">No plan fits these limits.</p>}
            </div>
            {result.hidden > 0 && (
              <p className="muted tiny">
                {result.hidden} plan{result.hidden > 1 ? "s" : ""} hidden: more than {fmt(num(s.maxBust), 0)}% bust risk.
              </p>
            )}
          </Card>
          {selected && <PlanDetail plan={selected} ctx={result.ctx} target={num(s.target)} onOpen={open} anchor={detail} />}
          <HowItWorks ceiling={result.req.noEdgeCeiling} />
        </div>
      )}
    </div>
  );
}

function PlanCard({ plan: p, best, selected, onSelect }) {
  const r = REALISM[p.realism.label];
  return (
    <button type="button" className={`planCard ${selected ? "active" : ""}`} aria-pressed={selected} onClick={onSelect}>
      <span className="planTop">
        <b>{planName(p)}</b>
        <span className="muted tiny" title="Risk : reward">
          1:{p.rr}
        </span>
        {best && <span className="badge pos">BEST</span>}
        <span className={`badge ${r.cls}`} title={`${r.tip} (${fmt(p.realism.sigmas, 1)}× a typical move)`}>
          {p.realism.label}
        </span>
      </span>
      <span className="planOdds">
        {probPct(p.reach)} <small className="muted">{oneIn(p.reach)}</small>
      </span>
      <span className="planFacts">
        <span>
          <span className="pos">{fmtPct(p.a * 100, { dp: 1 })}</span> / <span className="neg">{p.liquidationStop && p.L > 1 ? "liq." : `−${fmt(p.b * 100, 1)}%`}</span>
        </span>
        <span>{p.k} wins</span>
        <span>
          bust <span className="neg">{probPct(p.bust)}</span>
        </span>
      </span>
    </button>
  );
}

/** The boring alternative: save every month and let it grow. */
function SlowPath({ s, patch }) {
  const rows = [10, 20, 40, 80].map((annualPct) => ({ annualPct, months: monthsToTarget({ start: s.start, target: s.target, monthly: s.monthly, annualPct }) }));
  const span = (m) => (m == null ? "100+ years" : m < 24 ? `${m} months` : `${fmt(m / 12, 1)} years`);
  return (
    <div className="slowPath">
      <p className="outputLabel">
        Or the slow way, adding $
        <NumberField value={s.monthly} onChange={(v) => patch({ monthly: v })} step={50} aria-label="Monthly deposit" /> a month:
      </p>
      <div className="slowGrid">
        {rows.map((r) => (
          <div key={r.annualPct}>
            <span className="muted tiny">at {r.annualPct}% a year</span>
            <b>{span(r.months)}</b>
          </div>
        ))}
      </div>
    </div>
  );
}

function HowItWorks({ ceiling }) {
  return (
    <details className="card howItWorks">
      <summary>How the odds are worked out</summary>
      <ul className="ideaPoints small muted">
        <li>
          <b>Win rate</b> = stop ÷ (take-profit + stop) for a price with no trend, raised by your edge. The odds are exact for the recipe, not a
          simulation.
        </li>
        <li>
          <b>Time</b>: each trade gets days ÷ trades. If a move is too big for that window at your volatility, the trade closes flat and uses up
          one of your trades.
        </li>
        <li>
          <b>Stake</b>: putting less than 100% into each trade means a liquidation costs only that part. Bust risk drops a lot, but wins must be
          bigger.
        </li>
        <li>
          <b>Tries</b>: splitting the money gives several separate chances, but each one has further to go. Without an edge it doesn't improve
          the odds.
        </li>
        <li>
          Without an edge no plan can beat {probPct(ceiling)} (start ÷ target), whatever the leverage. Fees and funding push it lower. Real markets
          also gap and trend, so treat this as a guide, not a promise.
        </li>
      </ul>
    </details>
  );
}
