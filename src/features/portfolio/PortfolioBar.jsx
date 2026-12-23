import React, { useState } from "react";
import { Kbd, Private } from "../../components/ui";
import { usePortfolio } from "../../context/Portfolio";
import { useToast } from "../../context/Toast";
import { fmtCompact } from "../../lib/format";
import { ALL, addPortfolio, deletePortfolio, renamePortfolio } from "../../lib/portfolioStore";

/** Switch between portfolios, and create, rename or delete them. */
export default function PortfolioBar() {
  const p = usePortfolio();
  const toast = useToast();
  const [editing, setEditing] = useState(null); // null | "new" | portfolio id
  const active = p.portfolios.find((x) => x.id === p.activeId);
  const chips = p.portfolios.length > 1 ? [{ id: ALL, name: "All" }, ...p.portfolios] : p.portfolios;

  const submit = (name) => {
    const value = name.trim();
    if (value && editing === "new") {
      addPortfolio(value);
      toast(`Portfolio "${value}" created`, "ok");
    } else if (value) renamePortfolio(editing, value);
    setEditing(null);
  };
  const remove = () => {
    const count = p.wallets.length;
    const target = p.portfolios.find((x) => x.id !== active.id);
    const moves = count ? ` Its ${count} wallet${count > 1 ? "s" : ""} will move to "${target.name}".` : "";
    if (window.confirm(`Delete portfolio "${active.name}"?${moves}`)) deletePortfolio(active.id);
  };
  const nameInput = (initial) => (
    <input
      className="input portfolioName"
      autoFocus
      defaultValue={initial}
      placeholder="Portfolio name"
      maxLength={24}
      aria-label="Portfolio name"
      onBlur={(e) => submit(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          e.currentTarget.value = "";
          e.currentTarget.blur();
        }
      }}
    />
  );

  return (
    <div className="portfolioBar">
      <div className="portfolioChips" role="tablist" aria-label="Portfolios">
        {chips.map((x) =>
          editing === x.id ? (
            <React.Fragment key={x.id}>{nameInput(x.name)}</React.Fragment>
          ) : (
            <button key={x.id} type="button" role="tab" aria-selected={p.activeId === x.id} className={`portfolioChip ${p.activeId === x.id ? "active" : ""}`} onClick={() => p.setActive(x.id)}>
              {x.name}
              <small>
                <Private>${fmtCompact(p.portfolioTotals[x.id] || 0, (p.portfolioTotals[x.id] || 0) >= 10000 ? 1 : 0)}</Private>
              </small>
            </button>
          )
        )}
        {editing === "new" && nameInput("")}
      </div>
      <div className="portfolioTools">
        {chips.length > 1 && <Kbd combo="p" />}
        <button type="button" className="portfolioChip add" onClick={() => setEditing("new")} title="New portfolio">
          + New
        </button>
        {active && (
          <button type="button" className="ghost tiny" title={`Rename ${active.name}`} onClick={() => setEditing(active.id)}>
            ✎
          </button>
        )}
        {active && p.portfolios.length > 1 && (
          <button type="button" className="ghost tiny danger" title={`Delete ${active.name}`} onClick={remove}>
            ✕
          </button>
        )}
      </div>
    </div>
  );
}
