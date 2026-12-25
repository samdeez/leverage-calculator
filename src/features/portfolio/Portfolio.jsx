import React, { useEffect, useMemo, useRef, useState } from "react";
import Donut, { toSlices } from "../../components/charts/Donut";
import Sparkline from "../../components/charts/Sparkline";
import { axisPrice } from "../../components/charts/CandleChart";
import { Card, FoldCard, Kbd, Private, Segmented } from "../../components/ui";
import { usePortfolio } from "../../context/Portfolio";
import { useToast } from "../../context/Toast";
import { useHotkeys } from "../../hooks/useHotkeys";
import { usePersistentState } from "../../hooks/usePersistentState";
import { KINDS, changeUsd, isFailedTrade, isTrade } from "../../lib/activity";
import { CHAIN_FAMILIES, CHAIN_NAMES } from "../../lib/chains";
import { EVM_CHAINS } from "../../lib/chains/evm";
import { fmtCompact, fmtDate, fmtPct, fmtPrice, fmtToken, fmtUsd, shortAddr, signClass, timeAgo } from "../../lib/format";
import { RANGES, seriesFor } from "../../lib/history";
import { ASSETS } from "../../lib/live";
import { ALL, moveWallet, portfolioOf, removeWallet, updateWallet } from "../../lib/portfolioStore";
import { canLoadOlder, loadOlderEvents, syncWallets, useSyncStatus } from "../../lib/portfolioSync";
import { useSettings } from "../../lib/settingsStore";
import AddWallet from "./AddWallet";
import HistoryCard, { HISTORY_MODES } from "./HistoryCard";
import PortfolioBar from "./PortfolioBar";
import SyncStatus from "./SyncStatus";

const RANGE_KEYS = Object.keys(RANGES);

export default function Portfolio({ active, openInCalculator }) {
  const p = usePortfolio();
  const settings = useSettings();
  const [view, setView] = usePersistentState("levcal:portfolio.view.v1", {
    range: "1W",
    walletId: "",
    alloc: "asset",
    historyMode: "activity",
    feed: "trades",
    sort: "value",
    hideDust: true,
    walletsOpen: false,
    recentOpen: false,
  });
  const [query, setQuery] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const addRef = useRef(null);
  const searchRef = useRef(null);
  const [, forceTick] = useState(0);

  // Re-render "updated Xs ago" labels.
  useEffect(() => {
    if (!active) return undefined;
    const id = setInterval(() => forceTick((n) => n + 1), 5000);
    return () => clearInterval(id);
  }, [active]);

  const patchView = (patch) => setView((v) => ({ ...v, ...patch }));
  const selected = p.wallets.find((w) => w.id === view.walletId) || null;
  const noWallets = p.wallets.length === 0;
  // The wallets everything below is about: one wallet, or the visible ones in this portfolio.
  const scope = useMemo(() => (selected ? [selected] : p.wallets.filter((w) => !w.hidden)), [selected, p.wallets]);
  const shownIds = p.wallets.map((w) => w.id);
  const lastSynced = Math.min(...p.wallets.map((w) => p.byWallet[w.id]?.fetchedAt || 0), Infinity);

  useEffect(() => {
    if (showAdd && active) addRef.current?.focus();
  }, [showAdd, active]);

  useHotkeys(
    "Portfolio",
    [
      { id: "add", keys: ["a"], label: "Add wallet", run: () => setShowAdd(true) },
      { id: "refresh", keys: ["u"], label: "Refresh all wallets", run: () => { syncWallets(shownIds); } },
      { id: "portfolio", keys: ["p"], label: "Next portfolio", run: () => {
          const ids = p.portfolios.length > 1 ? [ALL, ...p.portfolios.map((x) => x.id)] : [p.activeId];
          p.setActive(ids[(ids.indexOf(p.activeId) + 1) % ids.length]);
        } },
      { id: "search", keys: ["f", "/"], label: "Search holdings", run: () => searchRef.current?.focus() },
      { id: "range", keys: ["g"], label: "Cycle history range", run: () => patchView({ range: RANGE_KEYS[(RANGE_KEYS.indexOf(view.range) + 1) % RANGE_KEYS.length] }) },
      { id: "wallet", keys: ["w"], label: "Cycle wallet filter", run: () => {
          const ids = ["", ...p.wallets.map((w) => w.id)];
          patchView({ walletId: ids[(ids.indexOf(view.walletId) + 1) % ids.length] });
        } },
      { id: "hmode", keys: ["m"], label: "Cycle history mode (activity / trades / tracked)", run: () => {
          const modes = HISTORY_MODES.map((m) => m.value);
          patchView({ historyMode: modes[(modes.indexOf(view.historyMode) + 1) % modes.length] });
        } },
      { id: "dust", keys: ["d"], label: "Toggle small balances", run: () => patchView({ hideDust: !view.hideDust }) },
    ],
    { enabled: active }
  );

  const source = selected ? p.byWallet[selected.id] : null;
  const holdings = useMemo(() => {
    let list = selected ? (source?.holdings || []).map((h) => ({ ...h, wallets: [selected.id] })) : p.summary.assets;
    const total = list.reduce((s, h) => s + h.value, 0);
    list = list.map((h) => ({ ...h, share: total ? (h.value / total) * 100 : 0 }));
    if (view.hideDust) list = list.filter((h) => h.value >= Number(settings.dustUsd || 0));
    if (query) {
      const q = query.toLowerCase();
      list = list.filter((h) => h.symbol?.toLowerCase().includes(q) || h.name?.toLowerCase().includes(q) || h.assetId?.toLowerCase() === q);
    }
    const sorters = {
      value: (a, b) => b.value - a.value,
      change: (a, b) => (b.change24h ?? -1e9) - (a.change24h ?? -1e9),
      symbol: (a, b) => a.symbol.localeCompare(b.symbol),
      amount: (a, b) => b.amount - a.amount,
    };
    return list.sort(sorters[view.sort] || sorters.value);
  }, [selected, source, p.summary.assets, view.hideDust, view.sort, query, settings.dustUsd]);

  const total = selected ? source?.total ?? 0 : p.summary.total;
  const events = useMemo(
    () => scope.flatMap((w) => (p.events[w.id]?.events || []).map((e) => ({ ...e, walletId: w.id }))).sort((a, b) => b.time - a.time),
    [scope, p.events]
  );
  const change = selected ? source?.change ?? null : p.summary.change;
  const changePct = total - change ? (change / (total - change)) * 100 : 0;

  const slices = useMemo(() => {
    if (view.alloc === "chain") {
      const chains = {};
      for (const h of holdings) chains[h.chain] = (chains[h.chain] || 0) + h.value;
      return toSlices(Object.entries(chains).map(([k, v]) => ({ key: k, label: CHAIN_NAMES[k] || k, value: v })));
    }
    if (view.alloc === "wallet") {
      return toSlices(p.wallets.filter((w) => !w.hidden).map((w) => ({ key: w.id, label: w.label, value: p.byWallet[w.id]?.total || 0 })));
    }
    // Same asset on several chains (e.g. ETH on mainnet + L2s) is one slice.
    const bySymbol = {};
    for (const h of holdings) {
      const k = h.symbol || h.id;
      bySymbol[k] = (bySymbol[k] || 0) + h.value;
    }
    return toSlices(Object.entries(bySymbol).map(([k, v]) => ({ key: k, label: k, value: v })));
  }, [view.alloc, holdings, p.wallets, p.byWallet]);

  const sparkFor = (ids) => seriesFor(p.history.slice(-48), { walletIds: ids }).map((x) => x.y);
  const trend = sparkFor(scope.map((w) => w.id));
  const portfolioName = p.portfolios.find((x) => x.id === p.activeId)?.name;

  if (!p.ready) return <div className="portfolio"><div className="chartEmpty" style={{ height: 160 }}>Opening your portfolio…</div></div>;

  return (
    <div className="portfolio">
      <PortfolioBar />

      {/* ------------------------------------------------------- SUMMARY */}
      <div className="summary resultgrid hero">
        <div>
          <div className="muted tiny">{selected ? selected.label : p.activeId === ALL ? "All portfolios" : p.portfolios.length > 1 ? portfolioName : "Total portfolio"}</div>
          <div className="heroPnl">
            <span className="heroCur">$</span>
            <Private>
              <span className="heroNum">{fmtUsd(total).slice(1)}</span>
            </Private>
          </div>
          <div className={`heroRoi ${signClass(change)}`}>
            {change == null ? (
              <span className="muted" title="No 24h change known yet">—</span>
            ) : (
              <>
                <Private>{fmtUsd(change, { sign: true })}</Private> ({fmtPct(changePct)})
              </>
            )}{" "}
            <span className="muted tiny">24h</span>
          </div>
          {settings.showLocal && Number(settings.localRate) > 0 && (
            <div className="muted small">
              <Private>
                {Math.round(total * Number(settings.localRate)).toLocaleString("en-US")} {settings.localSymbol}
              </Private>
            </div>
          )}
        </div>
        <div className="summaryMeta">
          {trend.length > 1 && <Sparkline values={trend} width={118} height={36} />}
          <button type="button" onClick={() => setShowAdd((v) => !v)}>
            + Wallet <Kbd combo="a" />
          </button>
        </div>
        {!noWallets && <SyncStatus walletIds={shownIds} lastSynced={Number.isFinite(lastSynced) ? lastSynced : 0} />}
      </div>

      {(showAdd || noWallets) && (
        <Card title="Add wallet" actions={!noWallets && <button className="ghost" onClick={() => setShowAdd(false)}>✕</button>}>
          <AddWallet inputRef={addRef} onDone={() => setShowAdd(false)} />
        </Card>
      )}

      {!noWallets && (
        <>
          <div className="grid2">
            <HistoryCard
              history={p.history}
              events={events}
              priceOf={p.priceOf}
              mode={view.historyMode}
              setMode={(historyMode) => patchView({ historyMode })}
              range={view.range}
              setRange={(range) => patchView({ range })}
              walletIds={scope.map((w) => w.id)}
              walletLabel={selected?.label}
              total={total}
              ready={scope.every((w) => p.byWallet[w.id]?.fetchedAt || p.byWallet[w.id]?.error)}
              syncing={scope.some((w) => !p.events[w.id]?.syncedAt)}
              syncErrors={scope.map((w) => p.events[w.id]?.error && `${w.label}: ${p.events[w.id].error}`).filter(Boolean)}
            />
            <Card
              title="Allocation"
              actions={
                <Segmented
                  size="sm"
                  value={view.alloc}
                  onChange={(alloc) => patchView({ alloc })}
                  options={[
                    { value: "asset", label: "Asset" },
                    { value: "chain", label: "Chain" },
                    { value: "wallet", label: "Wallet" },
                  ]}
                />
              }
            >
              <Donut
                items={slices}
                centerLabel={fmtUsd(total, { dp: 0 })}
                format={(v) => fmtUsd(v)}
                onSelect={(it) => view.alloc === "wallet" && it.key !== "other" && patchView({ walletId: it.key })}
              />
            </Card>
          </div>

          <WalletList view={view} patchView={patchView} sparkFor={sparkFor} />

          <Card
            title={`Holdings${selected ? ` · ${selected.label}` : ""}`}
            actions={
              <>
                <input
                  ref={searchRef}
                  className="input search"
                  placeholder="Search…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => e.key === "Escape" && (setQuery(""), e.currentTarget.blur())}
                  aria-label="Search holdings"
                />
                <Kbd combo="f" />
                <button type="button" className={`ghost ${view.hideDust ? "on" : ""}`} onClick={() => patchView({ hideDust: !view.hideDust })}>
                  {view.hideDust ? `≥ $${settings.dustUsd}` : "All"} <Kbd combo="d" />
                </button>
              </>
            }
          >
            <div className="tableScroll">
              <table className="table holdings">
                <thead>
                  <tr>
                    {[
                      ["symbol", "Asset"],
                      ["amount", "Amount"],
                      [null, "Price"],
                      ["change", "24h"],
                      ["value", "Value"],
                    ].map(([key, label]) => (
                      <th key={label} className={key ? "sortable" : ""} onClick={() => key && patchView({ sort: key })} aria-sort={view.sort === key ? "descending" : undefined}>
                        {label}
                        {view.sort === key && " ▾"}
                      </th>
                    ))}
                    <th aria-label="actions" />
                  </tr>
                </thead>
                <tbody>
                  {holdings.map((h) => (
                    <tr key={h.id}>
                      <td>
                        <div className="assetCell">
                          {h.icon ? <img src={h.icon} alt="" loading="lazy" width="22" height="22" /> : <span className="iconStub">{h.symbol?.[0]}</span>}
                          <div>
                            <b>{h.symbol}</b>
                            {!h.verified && <span className="badge warn" title="Not verified by Jupiter">?</span>}
                            <div className="muted tiny">
                              {CHAIN_NAMES[h.chain] || h.chain}
                              {h.wallets?.length > 1 && ` · ${h.wallets.length} wallets`}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <Private>
                          <span className="wideOnly">{fmtToken(h.amount)}</span>
                          <span className="phoneOnly">{shortAmount(h.amount)}</span>
                        </Private>
                      </td>
                      <td>
                        {h.priced || h.live ? (
                          <>
                            <span className="wideOnly">${fmtPrice(h.price)}</span>
                            <span className="phoneOnly">${axisPrice(h.price)}</span>
                          </>
                        ) : (
                          <span className="muted">n/a</span>
                        )}
                        {h.live && <i className="liveDot" title="Streaming price" />}
                      </td>
                      <td className={signClass(h.change24h)}>{h.change24h != null ? fmtPct(h.change24h) : "—"}</td>
                      <td>
                        <Private>{fmtUsd(h.value)}</Private>
                        <div className="shareBar">
                          <i style={{ width: `${Math.min(100, h.share)}%` }} />
                        </div>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="ghost tiny"
                          title="Open in Spot calculator"
                          disabled={!h.price}
                          onClick={() =>
                            openInCalculator({
                              asset: ASSETS[h.symbol] ? h.symbol : h.symbol?.slice(0, 10) || "",
                              invest: String(Math.round(h.value * 100) / 100),
                              entry: String(h.price),
                            })
                          }
                        >
                          calc
                        </button>
                      </td>
                    </tr>
                  ))}
                  {!holdings.length && (
                    <tr>
                      <td colSpan={6} className="muted center">
                        {scope.some((w) => !p.byWallet[w.id]?.fetchedAt && !p.byWallet[w.id]?.error) ? "Loading balances…" : "No holdings to show"}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>

          <ActivityCard wallet={selected} events={events} tab={view.feed} setTab={(feed) => patchView({ feed, recentOpen: true })} open={view.recentOpen} onToggle={() => patchView({ recentOpen: !view.recentOpen })} active={active} />
        </>
      )}
    </div>
  );
}

/** Amount that fits a phone column: 41.43K, 20.79, 0.003045 */
const shortAmount = (v) => (v >= 10000 ? fmtCompact(v, 2) : v >= 1 ? fmtCompact(v, 2) : v > 0 ? axisPrice(Number(v.toPrecision(3))) : "0");

function WalletList({ view, patchView, sparkFor }) {
  const p = usePortfolio();
  const sync = useSyncStatus();
  const toast = useToast();
  const [editing, setEditing] = useState(null);
  const total = p.summary.total;
  const shownIds = p.wallets.map((w) => w.id);

  const copy = async (addr) => {
    try {
      await navigator.clipboard.writeText(addr);
      toast("Address copied", "ok");
    } catch {
      /* ignore */
    }
  };

  const picked = p.wallets.find((w) => w.id === view.walletId);
  return (
    <FoldCard
      title="Wallets"
      summary={picked ? `${p.wallets.length} · showing ${picked.label}` : p.wallets.length}
      open={view.walletsOpen}
      onToggle={() => patchView({ walletsOpen: !view.walletsOpen })}
      actions={
        <button type="button" className={`ghost ${!view.walletId ? "on" : ""}`} onClick={() => patchView({ walletId: "" })}>
          All <Kbd combo="w" />
        </button>
      }
    >
      <ul className="walletList">
        {p.wallets.map((w, i) => {
          const data = p.byWallet[w.id] || {};
          const fam = CHAIN_FAMILIES[w.family];
          const isSel = view.walletId === w.id;
          const step = sync.running ? sync.wallets[w.id] : null;
          const explorer = w.family === "evm" ? `${EVM_CHAINS[0].explorer}${w.address}` : `${fam.explorer}${w.address}`;
          return (
            <li key={w.id} className={`${isSel ? "selected" : ""} ${w.hidden ? "hiddenW" : ""} ${step === "queued" || step === "balances" ? "syncing" : ""}`}>
              <button type="button" className="walletMain" onClick={() => patchView({ walletId: isSel ? "" : w.id })}>
                <span className={`chainBadge ${w.family}`}>{fam.short}</span>
                <span className="walletName">
                  {editing === w.id ? (
                    <input
                      className="input"
                      autoFocus
                      defaultValue={w.label}
                      onClick={(e) => e.stopPropagation()}
                      onBlur={(e) => {
                        updateWallet(w.id, { label: e.target.value.trim() || w.label });
                        setEditing(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") e.currentTarget.blur();
                        if (e.key === "Escape") setEditing(null);
                      }}
                    />
                  ) : (
                    <b>{w.label}</b>
                  )}
                  <span className="muted tiny">
                    {shortAddr(w.address, 5)} ·{" "}
                    {step === "queued" ? (
                      "waiting…"
                    ) : step === "balances" ? (
                      "syncing…"
                    ) : data.error ? (
                      <span className="neg">sync failed{data.fetchedAt ? ` · data from ${timeAgo(data.fetchedAt)}` : ""}</span>
                    ) : data.fetchedAt ? (
                      `synced ${timeAgo(data.fetchedAt)}`
                    ) : (
                      "not synced"
                    )}
                    {p.activeId === ALL && p.portfolios.length > 1 && ` · ${p.portfolios.find((x) => x.id === portfolioOf(w, p.portfolios))?.name}`}
                  </span>
                </span>
                <Sparkline values={sparkFor([w.id])} />
                <span className="walletValue">
                  <Private>{fmtUsd(data.total || 0)}</Private>
                  <span className="muted tiny">{w.hidden ? "excluded" : total ? fmtPct(((data.total || 0) / total) * 100, { sign: false, dp: 1 }) : ""}</span>
                </span>
              </button>
              <div className="walletActions">
                <button type="button" className="ghost tiny" title="Rename" onClick={() => setEditing(w.id)}>✎</button>
                <button type="button" className="ghost tiny" title="Copy address" onClick={() => copy(w.address)}>⧉</button>
                <a className="ghost tiny" href={explorer} target="_blank" rel="noreferrer" title="Open in explorer">↗</a>
                <button type="button" className="ghost tiny" title="Refresh" disabled={sync.running} onClick={() => syncWallets([w.id])}>↻</button>
                <button type="button" className="ghost tiny" title={w.hidden ? "Include in total" : "Exclude from total"} onClick={() => updateWallet(w.id, { hidden: !w.hidden })}>
                  {w.hidden ? "◌" : "◉"}
                </button>
                <button type="button" className="ghost tiny" title="Move up" disabled={i === 0} onClick={() => moveWallet(w.id, -1, shownIds)}>▲</button>
                <button type="button" className="ghost tiny" title="Move down" disabled={i === p.wallets.length - 1} onClick={() => moveWallet(w.id, 1, shownIds)}>▼</button>
                {p.portfolios.length > 1 && (
                  <select className="input moveTo" value={portfolioOf(w, p.portfolios)} onChange={(e) => updateWallet(w.id, { portfolioId: e.target.value })} title="Move to portfolio" aria-label={`Portfolio for ${w.label}`}>
                    {p.portfolios.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  className="ghost tiny danger"
                  title="Remove"
                  onClick={() => {
                    if (window.confirm(`Remove ${w.label}?`)) {
                      removeWallet(w.id);
                      if (isSel) patchView({ walletId: "" });
                    }
                  }}
                >
                  ✕
                </button>
              </div>
              {data.error && !step && <div className="neg tiny warnLine">{data.error}</div>}
              {data.warnings?.length > 0 && <div className="muted tiny warnLine">Some chains failed: {data.warnings.join(", ")}</div>}
            </li>
          );
        })}
      </ul>
    </FoldCard>
  );
}

const FEED_TABS = [
  { value: "trades", label: "Trades", combo: "t" },
  { value: "activity", label: "Activity", combo: "y" },
];

/** Net result of a transaction in USD, fees included. */
const eventNetUsd = (e, priceOf) =>
  e.changes.reduce((s, c) => s + changeUsd(c, priceOf), 0) - (e.fee || 0) * (priceOf(e.feeKey) ?? 0);

const txLabel = (e) => shortAddr(e.chain === "solana" || e.chain === "bitcoin" ? e.id : e.id.split(":").pop(), 5);

function EventRow({ e, priceOf, showWallet }) {
  const kind = (isFailedTrade(e) ? KINDS.failedTrade : KINDS[e.kind]) || KINDS.other;
  const net = eventNetUsd(e, priceOf);
  const out = e.changes.filter((c) => c.amount < 0);
  const inc = e.changes.filter((c) => c.amount > 0);
  const leg = (c) => (
    <span key={c.key} className={`leg ${c.amount > 0 ? "pos" : "neg"}`} title={c.assetId}>
      {c.amount > 0 ? "+" : "−"}
      <Private>{fmtToken(Math.abs(c.amount))}</Private> {c.symbol}
      <span className="muted tiny"> {fmtUsd(Math.abs(changeUsd(c, priceOf)))}</span>
    </span>
  );
  return (
    <li className="eventRow">
      <span className={`badge kind ${kind.tone}`}>{kind.label}</span>
      <div className="legs">
        {e.kind === "arb" ? (
          <>
            <span className="route" title="Tokens the trade passed through">
              {(e.routeSymbols || []).join(" → ") || "route"}
              {e.routeSymbols?.length > 1 && ` → ${e.routeSymbols[0]}`}
            </span>
            {e.changes.map(leg)}
          </>
        ) : e.kind === "swap" ? (
          <>
            {out.map(leg)}
            <span className="muted">→</span>
            {inc.map(leg)}
          </>
        ) : e.changes.length ? (
          e.changes.map(leg)
        ) : (
          <span className="muted small">{e.ok ? "No balance change" : e.dex ? "Trade reverted — fee paid" : "Transaction failed"}</span>
        )}
      </div>
      <div className="eventMeta">
        {(e.kind === "arb" || (e.kind !== "swap" && e.changes.length > 0)) && (
          <b className={signClass(net)} title={e.kind === "arb" ? "Net result after fees" : undefined}>
            <Private>{fmtUsd(net, { sign: true, dp: Math.abs(net) < 1 ? 4 : 2 })}</Private>
          </b>
        )}
        <span className="muted tiny">
          {showWallet && `${showWallet} · `}
          {CHAIN_NAMES[e.chain] || e.chain}
          {e.fee ? ` · fee ${fmtToken(e.fee)}` : ""}
        </span>
        <span className="muted tiny">
          <a href={e.url} target="_blank" rel="noreferrer" className="mono txid" title={e.id}>
            {txLabel(e)} ↗
          </a>
          {" · "}
          {e.pending ? "pending" : e.time ? timeAgo(e.time) : "—"}
        </span>
      </div>
    </li>
  );
}

function ActivityCard({ wallet, events, tab, setTab, open, onToggle, active }) {
  const p = usePortfolio();
  const sync = useSyncStatus();
  const [limit, setLimit] = useState(20);
  const targets = wallet ? [wallet] : p.wallets.filter((w) => !w.hidden);
  const syncing = sync.running;
  const labelOf = Object.fromEntries(p.wallets.map((w) => [w.id, w.label]));
  const trades = events.filter(isTrade);
  const shown = tab === "trades" ? trades : events;
  const list = shown.slice(0, limit);
  const pageable = targets.filter((w) => canLoadOlder(w) && !p.events[w.id]?.exhausted);
  const [loadingOlder, setLoadingOlder] = useState(false);

  const tradeStats = useMemo(() => {
    const nets = trades.map((e) => eventNetUsd(e, p.priceOf));
    const arbs = trades.filter((e) => e.kind === "arb");
    const arbNets = arbs.map((e) => eventNetUsd(e, p.priceOf));
    const failed = events.filter(isFailedTrade);
    const failedFees = failed.reduce((s, e) => s + eventNetUsd(e, p.priceOf), 0);
    return {
      net: nets.reduce((s, v) => s + v, 0) + failedFees,
      arbs: arbs.length,
      arbWins: arbNets.filter((v) => v > 0).length,
      failed: failed.length,
      failedFees,
    };
  }, [trades, events, p.priceOf]);

  const loadOlder = async () => {
    setLoadingOlder(true);
    try {
      await Promise.all(pageable.map((w) => loadOlderEvents(w)));
      setLimit((n) => n + 100);
    } finally {
      setLoadingOlder(false);
    }
  };

  useHotkeys(
    "Portfolio",
    [
      ...FEED_TABS.map((t) => ({ id: `feed-${t.value}`, keys: [t.combo], label: `Show recent ${t.label.toLowerCase()}`, run: () => setTab(t.value) })),
      { id: "older", keys: ["o"], label: "Load older transactions", run: () => open && pageable.length && !loadingOlder && !syncing && loadOlder() },
    ],
    { enabled: active }
  );

  return (
    <FoldCard
      title="Recent"
      summary={open ? null : `${trades.length} trade${trades.length === 1 ? "" : "s"} · ${events.length} transaction${events.length === 1 ? "" : "s"}`}
      open={open}
      onToggle={onToggle}
      actions={
          <Segmented
            size="sm"
            value={tab}
            onChange={(t) => {
              setTab(t);
              setLimit(20);
            }}
            options={FEED_TABS.map((t) => ({ ...t, label: `${t.label} ${t.value === "trades" ? trades.length : events.length}` }))}
          />
      }
    >
      {tab === "trades" && (trades.length > 0 || tradeStats.failed > 0) && (
        <div className="historyStats">
          <span>
            <span className="muted tiny">Net after fees </span>
            <b className={signClass(tradeStats.net)}>
              <Private>{fmtUsd(tradeStats.net, { sign: true })}</Private>
            </b>
          </span>
          {tradeStats.arbs > 0 && (
            <span>
              <span className="muted tiny">Arbs </span>
              {tradeStats.arbs} · {fmtPct((tradeStats.arbWins / tradeStats.arbs) * 100, { sign: false, dp: 0 })} profitable
            </span>
          )}
          {tradeStats.failed > 0 && (
            <span title="Failed DEX transactions: no trade happened, but the fee was paid">
              <span className="muted tiny">Failed attempts </span>
              {tradeStats.failed} · <span className="neg">{fmtUsd(tradeStats.failedFees, { sign: true, dp: 4 })}</span> fees
            </span>
          )}
          <span className="muted tiny">at current prices</span>
        </div>
      )}
      <ul className="activity">
        {list.map((e) => (
          <EventRow key={`${e.walletId}:${e.id}`} e={e} priceOf={p.priceOf} showWallet={!wallet && p.wallets.length > 1 ? labelOf[e.walletId] : null} />
        ))}
        {!list.length && (
          <li className="muted small">
            {syncing ? "Loading on-chain activity…" : tab === "trades" ? "No trades found in loaded transactions" : "No recent transactions"}
          </li>
        )}
      </ul>
      <div className="actionRow">
        {shown.length > limit && (
          <button className="ghost" onClick={() => setLimit((n) => n + 25)}>
            Show more ({shown.length - limit})
          </button>
        )}
        {pageable.length > 0 && (
          <button className="ghost" onClick={loadOlder} disabled={loadingOlder || syncing}>
            {loadingOlder ? "Loading older…" : "Load older transactions"} <Kbd combo="o" />
          </button>
        )}
      </div>
      <div className="syncInfo muted tiny">
        {targets.map((w) => {
          const st = p.events[w.id];
          if (!st?.syncedAt) return <div key={w.id}>{w.label}: {syncing ? "loading transactions…" : "transactions not loaded yet"}</div>;
          const count = st.events?.length || 0;
          const oldest = st.events?.at(-1)?.time;
          return (
            <div key={w.id}>
              {w.label}: {count} transaction{count === 1 ? "" : "s"}
              {oldest ? ` back to ${fmtDate(oldest)}` : ""} · synced {timeAgo(st.syncedAt)}
              {st.stats?.source ? ` via ${st.stats.source}` : ""}
              {st.exhausted && " · full history loaded"}
              {st.stats?.warning && <span className="warn"> · {st.stats.warning}</span>}
              {st.error && <span className="warn"> · last sync failed: {st.error}</span>}
              {st.olderError && <span className="warn"> · loading older failed: {st.olderError}</span>}
            </div>
          );
        })}
      </div>
    </FoldCard>
  );
}
