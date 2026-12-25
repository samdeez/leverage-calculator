import React, { useEffect, useMemo, useState } from "react";
import { Modal, Private } from "../../components/ui";
import { SOL_MINT } from "../../lib/jupiter";
import { fmtCompact, fmtPct, fmtPrice, fmtToken, fmtUsd, shortAddr, signClass } from "../../lib/format";
import { toNum } from "../../lib/trade/amounts";
import { POPULAR, loadTokens, searchTokens, trendingTokens } from "../../lib/trade/tokens";
import { isAddress } from "../../lib/trade/tx";

export function TokenIcon({ token, size = 24 }) {
  const [broken, setBroken] = useState(null);
  if (!token?.icon || broken === token.icon)
    return (
      <span className="tokenIcon blank" style={{ width: size, height: size, fontSize: size * 0.4 }}>
        {(token?.symbol || "?").slice(0, 2)}
      </span>
    );
  return <img className="tokenIcon" src={token.icon} alt="" width={size} height={size} loading="lazy" onError={() => setBroken(token.icon)} />;
}

export default function TokenPicker({ title, balances, onPick, onClose }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState(null);
  const [lists, setLists] = useState({ owned: [], popular: [], trending: [] });
  const [error, setError] = useState("");
  const [at, setAt] = useState(0);
  const q = query.trim();

  useEffect(() => {
    let live = true;
    const ownedMints = balances ? [...(balances.lamports > 0n ? [SOL_MINT] : []), ...Object.keys(balances.tokens).filter((m) => m !== SOL_MINT)].slice(0, 90) : [];
    loadTokens([...ownedMints, ...POPULAR].slice(0, 100), 120000)
      .then((all) => {
        if (!live) return;
        const held = (m) => (m === SOL_MINT ? toNum(balances.lamports, 9) : toNum(balances.tokens[m].raw, balances.tokens[m].decimals));
        const owned = ownedMints
          .map((m) => all[m] && { ...all[m], held: held(m), heldUsd: held(m) * (all[m].price || 0) })
          .filter(Boolean)
          .sort((a, b) => b.heldUsd - a.heldUsd);
        setLists((l) => ({ ...l, owned, popular: POPULAR.map((m) => all[m]).filter(Boolean) }));
      })
      .catch(() => live && setError("Couldn't load tokens. Try again in a few seconds."));
    trendingTokens()
      .then((trending) => live && setLists((l) => ({ ...l, trending })))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [balances]);

  useEffect(() => {
    setFound(null);
    setAt(0);
    setError("");
    if (!q) return undefined;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      searchTokens(q, ctrl.signal)
        // Verified tokens first: copycats share names with the real one.
        .then((r) => !ctrl.signal.aborted && setFound([...r].sort((a, b) => b.verified - a.verified).slice(0, 30)))
        .catch(() => !ctrl.signal.aborted && setError("Search failed. Try again in a few seconds."));
    }, 300);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q]);

  const heldBy = useMemo(() => Object.fromEntries(lists.owned.map((t) => [t.mint, t])), [lists.owned]);
  const groups = q
    ? [["", (found || []).map((t) => heldBy[t.mint] || t)]]
    : [
        ["In your wallet", lists.owned.filter((t) => t.heldUsd >= 0.01).slice(0, 25)],
        ["Popular", lists.popular],
        ["Trending now", lists.trending],
      ];
  const flat = groups.flatMap(([, list]) => list);

  const onKeyDown = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = Math.max(0, Math.min(flat.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)));
      setAt(next);
      document.getElementById(`tok-${next}`)?.scrollIntoView({ block: "nearest" });
    }
    if (e.key === "Enter" && flat[at]) onPick(flat[at]);
  };

  let i = -1;
  return (
    <Modal title={title} onClose={onClose}>
      <div onKeyDown={onKeyDown}>
        <input className="input wide" placeholder="Name, symbol or token address" value={query} onChange={(e) => setQuery(e.target.value)} spellCheck={false} aria-label="Search tokens" />
        <div className="tokenList">
          {groups.map(([name, list]) =>
            list.length ? (
              <React.Fragment key={name}>
                {name && <h4>{name}</h4>}
                {list.map((t) => {
                  i += 1;
                  const n = i;
                  return (
                    <button key={`${name}${t.mint}`} id={`tok-${n}`} type="button" className={`tokenRow ${n === at ? "at" : ""}`} onClick={() => onPick(t)} onMouseMove={() => at !== n && setAt(n)}>
                      <TokenIcon token={t} size={30} />
                      <span className="tokenName">
                        <b>
                          {t.symbol}
                          {t.verified ? (
                            <span className="verified" title="Verified by Jupiter">
                              ✓
                            </span>
                          ) : (
                            <span className="badge warn">{t.warnings.includes("Flagged as suspicious") ? "suspicious" : "unverified"}</span>
                          )}
                        </b>
                        <small className="muted">
                          {t.name} · {shortAddr(t.mint)}
                        </small>
                      </span>
                      <span className="tokenSide">
                        {t.held ? (
                          <Private>
                            <b>{fmtToken(t.held)}</b>
                            <small className="muted">{fmtUsd(t.heldUsd)}</small>
                          </Private>
                        ) : (
                          <>
                            <b>{t.price ? `$${fmtPrice(t.price)}` : "—"}</b>
                            <small className={signClass(t.change24h)}>{t.change24h != null ? fmtPct(t.change24h, { dp: 1 }) : t.mcap ? `$${fmtCompact(t.mcap, 1)}` : ""}</small>
                          </>
                        )}
                      </span>
                    </button>
                  );
                })}
              </React.Fragment>
            ) : null
          )}
          {error && <p className="muted small">{error}</p>}
          {!error && q && !found && <p className="muted small">Searching…</p>}
          {q && found?.length === 0 && <p className="muted small">{isAddress(q) ? "No token with this address is known to Jupiter." : "Nothing found. Try pasting the token's address."}</p>}
          {!error && !q && !flat.length && <p className="muted small">Loading…</p>}
        </div>
      </div>
    </Modal>
  );
}
