import React, { useState } from "react";
import { useWidth } from "../../hooks/useSize";
import { fmtCompact, fmtDate, fmtPct, fmtPrice, signClass } from "../../lib/format";

const TOP = 10;
const AXIS = 20;

/** Short axis price: 0.0000020234 → 0.0₅2023, the zeros counted in the subscript. */
export function axisPrice(p) {
  if (!(p > 0) || p >= 0.001) return fmtPrice(p);
  const [digits, exp] = p.toExponential(3).split("e-");
  const zeros = [...String(Number(exp) - 1)].map((d) => "₀₁₂₃₄₅₆₇₈₉"[d]).join("");
  return `0.0${zeros}${digits.replace(".", "").replace(/0+$/, "")}`;
}

function ticks(lo, hi, n = 4) {
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const out = [];
  for (let k = Math.ceil(lo / step); k * step <= hi; k++) out.push(k * step);
  return out;
}

/**
 * Candles with a volume strip underneath. Rising candles are hollow and
 * falling ones filled, so direction doesn't depend on telling red from green.
 */
export default function CandleChart({ data, height = 300, ariaLabel, stale }) {
  const [wrapRef, width] = useWidth();
  const [hover, setHover] = useState(null);
  const ready = width > 0 && data.length > 1;
  const volH = Math.round(height * 0.16);
  const plotH = height - AXIS - volH - 10;
  const lo = Math.min(...data.map((d) => d.l));
  const hi = Math.max(...data.map((d) => d.h));
  const right = 14 + 6.8 * Math.max(4, ...ticks(lo, hi).map((t) => axisPrice(t).length), axisPrice(data[data.length - 1]?.c).length);
  const plotW = Math.max(10, width - right);
  const pad = (hi - lo || hi * 0.01 || 1) * 0.05;
  const y = (p) => TOP + ((hi + pad - p) / (hi - lo + 2 * pad)) * (plotH - TOP);
  const slot = plotW / Math.max(1, data.length);
  const x = (i) => (i + 0.5) * slot;
  const body = Math.max(1, Math.min(12, slot - 2));
  const maxV = Math.max(1e-9, ...data.map((d) => d.v));
  const last = data[data.length - 1];
  const active = hover != null && data[hover] ? data[hover] : null;
  const shown = active || last;

  const locate = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    setHover(Math.max(0, Math.min(data.length - 1, Math.floor((e.clientX - box.left) / slot))));
  };
  const onKeyDown = (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    setHover((h) => Math.max(0, Math.min(data.length - 1, (h ?? data.length - 1) + step)));
  };
  const labels = ready ? Array.from({ length: Math.max(2, Math.floor(plotW / 110)) }, (_, k, n = Math.max(2, Math.floor(plotW / 110))) => Math.floor(((k + 0.5) / n) * data.length)) : [];
  const daily = ready && data[1].t - data[0].t >= 86400e3;

  return (
    <div className={`candleWrap ${stale ? "stale" : ""}`} ref={wrapRef}>
      <div className="candleRead" aria-live="off">
        {shown && (
          <>
            <span className="muted">{fmtDate(shown.t, !daily)}</span>
            {[
              ["O", shown.o],
              ["H", shown.h],
              ["L", shown.l],
              ["C", shown.c],
            ].map(([k, v]) => (
              <span key={k}>
                <span className="muted">{k}</span> {fmtPrice(v)}
              </span>
            ))}
            <span className={signClass(shown.c - shown.o)}>{fmtPct((shown.c / shown.o - 1) * 100)}</span>
            <span>
              <span className="muted">Vol</span> ${fmtCompact(shown.v, 1)}
            </span>
          </>
        )}
      </div>
      <div style={{ height }}>
        {ready && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={ariaLabel}
            tabIndex={0}
            onKeyDown={onKeyDown}
            onPointerMove={locate}
            onPointerDown={locate}
            onPointerLeave={() => setHover(null)}
            onBlur={() => setHover(null)}
          >
            {ticks(lo, hi).map((t) => (
              <g key={t}>
                <line x1="0" x2={plotW} y1={y(t)} y2={y(t)} className="gridLine" />
                {Math.abs(y(t) - y(last.c)) > 15 && (
                  <text x={plotW + 6} y={y(t) + 4} className="axisText">
                    {axisPrice(t)}
                  </text>
                )}
              </g>
            ))}
            {labels.map((i) => (
              <text key={i} x={x(i)} y={height - 5} textAnchor="middle" className="axisText">
                {daily ? new Date(data[i].t).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : fmtDate(data[i].t).replace(/^(\w+ \d+), /, slot * data.length > 0 && data[data.length - 1].t - data[0].t > 2 * 86400e3 ? "$1 " : "")}
              </text>
            ))}
            {data.map((d, i) => {
              const up = d.c >= d.o;
              const top = y(Math.max(d.o, d.c));
              const h = Math.max(1, y(Math.min(d.o, d.c)) - top);
              const vh = Math.max(d.v ? 1 : 0, (d.v / maxV) * volH);
              return (
                <g key={d.t} className={up ? "candle up" : "candle down"}>
                  <line x1={x(i)} x2={x(i)} y1={y(d.h)} y2={top} />
                  <line x1={x(i)} x2={x(i)} y1={top + h} y2={y(d.l)} />
                  <rect x={x(i) - body / 2} y={top} width={body} height={h} className="body" />
                  <rect x={x(i) - body / 2} y={height - AXIS - vh} width={body} height={vh} className="vol" />
                </g>
              );
            })}
            <line x1="0" x2={plotW} y1={y(last.c)} y2={y(last.c)} className="lastLine" />
            <g transform={`translate(${plotW + 2},${y(last.c)})`}>
              <rect y="-9" width={right - 4} height="18" rx="3" className="lastTag" />
              <text x="4" y="4" className="lastText">
                {axisPrice(last.c)}
              </text>
            </g>
            {active && <line x1={x(hover)} x2={x(hover)} y1={TOP} y2={height - AXIS} className="crosshair" />}
          </svg>
        )}
      </div>
    </div>
  );
}
