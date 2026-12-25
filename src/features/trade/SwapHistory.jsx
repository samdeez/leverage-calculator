import React from "react";
import { Card, Private } from "../../components/ui";
import { fmtDate, fmtToken, shortAddr } from "../../lib/format";
import { toNum } from "../../lib/trade/amounts";
import { swapsStore } from "../../lib/trade/execute";

const STATUS = {
  sending: ["sending", "warn"],
  confirmed: ["done", "pos"],
  failed: ["reverted", "neg"],
  expired: ["not executed", ""],
  unknown: ["unconfirmed", "warn"],
};

export default function SwapHistory({ wallet }) {
  const all = swapsStore.use();
  const swaps = wallet ? all.filter((s) => s.wallet === wallet) : all;
  if (!swaps.length) return null;
  return (
    <Card title="Your swaps" className="swapHistory">
      <ul>
        {swaps.slice(0, 20).map((s) => {
          const [label, tone] = STATUS[s.status] || STATUS.unknown;
          return (
            <li key={s.id}>
              <span className="swapWhat">
                <Private>
                  {fmtToken(toNum(BigInt(s.inAmount), s.inDecimals))} {s.inSymbol} → {["confirmed", "sending"].includes(s.status) ? fmtToken(toNum(BigInt(s.outAmount), s.outDecimals)) : ""} {s.outSymbol}
                </Private>
                <small className="muted">
                  {fmtDate(s.at)} · {s.provider}
                  {s.tookMs ? ` · ${(s.tookMs / 1000).toFixed(1)}s` : ""}
                </small>
              </span>
              <span className={`badge ${tone}`}>{label}</span>
              {s.signature && (
                <a href={`https://solscan.io/tx/${s.signature}`} target="_blank" rel="noreferrer" className="small">
                  {shortAddr(s.signature)}
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
