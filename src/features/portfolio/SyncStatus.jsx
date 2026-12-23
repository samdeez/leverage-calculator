import React from "react";
import { Kbd } from "../../components/ui";
import { timeAgo } from "../../lib/format";
import { syncWallets, useSyncStatus } from "../../lib/portfolioSync";

/** What the sync is doing, how far along it is, and the button to run it again. */
export default function SyncStatus({ walletIds, lastSynced }) {
  const s = useSyncStatus();
  // Balances are most of what people wait for, so they get most of the bar.
  const share = s.total ? s.done / s.total : 0;
  const progress = !s.running ? 100 : s.phase === "balances" ? 5 + share * 55 : 60 + (s.pricing ? 0 : 15) + share * 24;
  const failed = s.errors.length;
  const rest = [s.pricing && "prices", s.done < s.total && `transactions ${s.done}/${s.total}`].filter(Boolean).join(" and ");
  const label = s.running
    ? s.phase === "balances"
      ? `Syncing balances ${s.done}/${s.total}`
      : `Balances ready · updating ${rest}`
    : failed
      ? `${failed} problem${failed > 1 ? "s" : ""} in last sync`
      : lastSynced
        ? "Up to date"
        : "Not synced yet";

  return (
    <div className={`syncBox ${s.running ? "running" : failed ? "failed" : "ok"}`} role="status">
      <div className="syncLine">
        <i className="syncDot" />
        <span>
          {label}
          {!s.running && lastSynced > 0 && <span className="muted"> · synced {timeAgo(lastSynced)}</span>}
        </span>
        <button type="button" onClick={() => syncWallets(walletIds)} disabled={s.running} title="Sync these wallets again">
          ↻ Refresh <Kbd combo="u" />
        </button>
      </div>
      <div className="syncBar">
        <i style={{ width: `${progress}%` }} />
      </div>
      {!s.running && failed > 0 && (
        <details className="tiny">
          <summary>Show details</summary>
          {s.errors.map((e) => (
            <div key={e}>{e}</div>
          ))}
        </details>
      )}
    </div>
  );
}
