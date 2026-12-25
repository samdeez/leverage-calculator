import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Kbd, Private } from "../../components/ui";
import { useToast } from "../../context/Toast";
import { useHotkeys } from "../../hooks/useHotkeys";
import { usePersistentState } from "../../hooks/usePersistentState";
import { SOL_MINT } from "../../lib/jupiter";
import { fmtPct, fmtToken, fmtUsd } from "../../lib/format";
import { setSettings, useSettings } from "../../lib/settingsStore";
import { fromRaw, percentOf, toNum, toRaw } from "../../lib/trade/amounts";
import { balanceOf, fetchTradeBalances } from "../../lib/trade/balances";
import { bestQuote, rankQuotes, soleSigner } from "../../lib/trade/engine";
import { Rejected, executeSwap, resumeSwaps } from "../../lib/trade/execute";
import { SEED, USDC, isStable, loadTokens } from "../../lib/trade/tokens";
import { sendsItself, signWith, useWallet } from "../../lib/trade/wallet";
import NumberField from "../../components/NumberField";
import MarketCard from "./MarketCard";
import QuoteDetails from "./QuoteDetails";
import SwapHistory from "./SwapHistory";
import TokenPicker, { TokenIcon } from "./TokenPicker";
import { useQuotes } from "./useQuotes";
import { openWalletDialog } from "./WalletButton";

const SOL_RESERVE = 10_000_000n; // kept back by "Max" for fees and account deposits
const WARN_LOSS = 3;
const BLOCK_LOSS = 10;

export default function Trade({ active }) {
  const toast = useToast();
  const settings = useSettings();
  const { wallet, account } = useWallet();
  const taker = account?.address || null;
  const [pair, setPair] = usePersistentState("levcal:pair.v1", { in: SEED[SOL_MINT], out: SEED[USDC] });
  const [amount, setAmount] = useState("");
  const [picker, setPicker] = useState(null); // "in" | "out"
  const [fresh, setFresh] = useState({}); // latest token details by mint
  const [balances, setBalances] = useState(null);
  const [balanceError, setBalanceError] = useState(false);
  const [phase, setPhase] = useState("idle"); // idle | signing | sending
  const [frozen, setFrozen] = useState(null); // the quote being signed
  const [accepted, setAccepted] = useState(null); // pair key whose bad price was accepted
  const inputRef = useRef(null);

  const tin = { ...pair.in, ...fresh[pair.in.mint] };
  const tout = { ...pair.out, ...fresh[pair.out.mint] };
  const busy = phase !== "idle";

  /* ------------------------------------------------- balances and prices */

  const takerRef = useRef(taker);
  takerRef.current = taker;
  const refreshBalances = useCallback(async () => {
    const who = takerRef.current;
    if (!who) return;
    try {
      const b = await fetchTradeBalances(who);
      if (takerRef.current === who) {
        setBalances(b);
        setBalanceError(false);
      }
    } catch {
      if (takerRef.current === who) setBalanceError(true);
    }
  }, []);
  useEffect(() => {
    setBalances(null);
    setBalanceError(false);
    refreshBalances();
  }, [taker, refreshBalances]);

  const mints = `${pair.in.mint},${pair.out.mint}`;
  useEffect(() => {
    if (!active) return undefined;
    const load = () => !document.hidden && loadTokens([...mints.split(","), SOL_MINT], 45000).then((t) => setFresh((f) => ({ ...f, ...t }))).catch(() => {});
    load();
    const id = setInterval(load, 60000);
    return () => clearInterval(id);
  }, [mints, active]);

  useEffect(() => {
    resumeSwaps(SOL_MINT);
    import("@solana/kit").catch(() => {}); // warm up, so the first quote isn't slower
  }, []);

  /* --------------------------------------------------------------- quotes */

  const raw = toRaw(amount, tin.decimals);
  const balance = balanceOf(balances, tin.mint);
  const enough = balance != null && raw <= balance;
  // A transaction can only be built and checked for a wallet that can afford it.
  const buildFor = taker && enough ? taker : null;
  const { slippageBps, tradeSpeed: speed } = settings;
  const ctx =
    active && raw > 0n && tin.mint !== tout.mint && !(taker && !balances && !balanceError)
      ? {
          key: [tin.mint, tout.mint, raw, buildFor, slippageBps, speed].join("|"),
          inMint: tin.mint,
          outMint: tout.mint,
          amount: raw,
          taker: buildFor,
          inAccount: balances?.tokens[tin.mint]?.account,
          slippageBps,
          speed,
        }
      : null;
  const { quotes: live, loading, refresh } = useQuotes(ctx, busy);
  const quotes = useMemo(() => (sendsItself(wallet) ? live.filter(soleSigner) : live), [live, wallet]);

  const solPrice = fresh[SOL_MINT]?.price;
  const lamportValue = tout.mint === SOL_MINT ? 1 : solPrice && tout.price ? (solPrice / 1e9 / tout.price) * 10 ** tout.decimals : 0;
  const best = frozen || bestQuote(quotes, lamportValue);
  const ranked = rankQuotes(quotes, lamportValue);

  const outNum = best ? toNum(best.out, tout.decimals) : null;
  const inUsd = tin.price ? toNum(raw, tin.decimals) * tin.price : null;
  const outUsd = best && tout.price ? outNum * tout.price : null;
  const loss = inUsd > 0 && outUsd != null ? (1 - outUsd / inUsd) * 100 : null;
  const unknownValue = best && loss == null;
  const badPrice = loss >= BLOCK_LOSS || unknownValue;
  const pairKey = `${mints}|${amount}`;
  const risks = [tin, tout].flatMap((t) => (t.warnings?.length ? [`${t.symbol}: ${t.warnings.join(" · ")}`] : []));

  /* -------------------------------------------------------------- actions */

  const pick = (side, token) => {
    setPicker(null);
    const other = side === "in" ? "out" : "in";
    const { mint, symbol, name, icon, decimals, verified, warnings } = token;
    const slim = { mint, symbol, name, icon, decimals, verified, warnings };
    setFresh((f) => ({ ...f, [mint]: token.price !== undefined ? token : f[mint] }));
    setPair((p) => (p[other].mint === mint ? { in: p.out, out: p.in } : { ...p, [side]: slim }));
    if (side === "in" && mint !== pair.in.mint) setAmount("");
  };
  const flip = () => {
    setPair((p) => ({ in: p.out, out: p.in }));
    // Continue with what you would have received.
    setAmount(best ? fromRaw(best.out, tout.decimals) : "");
  };
  const part = (pct) => {
    if (balance == null) return;
    let v = percentOf(balance, pct);
    if (tin.mint === SOL_MINT && balance - v < SOL_RESERVE) v = balance > SOL_RESERVE ? balance - SOL_RESERVE : 0n;
    setAmount(fromRaw(v, tin.decimals));
  };

  const swap = async () => {
    if (!best?.tx || !ctx || busy) return;
    const quote = best;
    setFrozen(quote);
    setPhase("signing");
    try {
      const result = await executeSwap({
        quote,
        ctx,
        solMint: SOL_MINT,
        meta: { inSymbol: tin.symbol, outSymbol: tout.symbol, inDecimals: tin.decimals, outDecimals: tout.decimals },
        sign: async (bytes) => {
          const answer = await signWith(ctx.taker, bytes);
          setPhase("sending");
          return answer;
        },
      });
      const got = `${fmtToken(toNum(BigInt(result.outAmount), tout.decimals))} ${tout.symbol}`;
      if (result.status === "confirmed") {
        toast(`Swapped: received ${got}${result.tookMs ? ` in ${(result.tookMs / 1000).toFixed(1)}s` : ""}`, "ok", 6000);
        setAmount("");
      } else if (result.status === "failed") toast("The swap was reverted on-chain. Only the network fee was spent.", "warn", 8000);
      else if (result.status === "expired") toast("The swap didn't go through. Nothing was traded, so you can try again.", "warn", 8000);
      else toast("Couldn't confirm the swap yet. Check it below before trying again.", "warn", 10000);
    } catch (err) {
      toast(err instanceof Rejected ? err.message : err.message || "Swap failed", "warn", 6000);
    } finally {
      setFrozen(null);
      setPhase("idle");
      refreshBalances();
      setTimeout(refreshBalances, 4000);
    }
  };

  let action = { label: "Swap", run: swap, disabled: false };
  if (!taker) action = { label: "Connect wallet", run: openWalletDialog };
  else if (phase === "signing") action = { label: "Approve in your wallet…", disabled: true };
  else if (phase === "sending") action = { label: "Sending…", disabled: true };
  else if (raw === 0n) action = { label: "Enter an amount", disabled: true };
  else if (balances == null) action = balanceError ? { label: "Couldn't load balance. Retry", run: refreshBalances } : { label: "Loading balance…", disabled: true };
  else if (!enough) action = { label: `Not enough ${tin.symbol}`, disabled: true };
  else if (!best) {
    const waiting = loading || !quotes.length || quotes.some((q) => q.state === "checking");
    action = waiting ? { label: "Finding the best price…", disabled: true } : { label: quotes.every((q) => q.reason === "No route") ? "No route for this pair" : "No safe quote. Retry", run: refresh };
  } else if (badPrice && accepted !== pairKey) action = { ...action, disabled: true };

  useHotkeys(
    "Trade",
    [
      { id: "amount", keys: ["/"], label: "Edit amount", run: () => inputRef.current?.focus() },
      { id: "flip", keys: ["x"], label: "Flip tokens", run: () => !busy && flip() },
      { id: "in", keys: ["s"], label: "Choose token to sell", run: () => !busy && setPicker("in") },
      { id: "out", keys: ["b"], label: "Choose token to buy", run: () => !busy && setPicker("out") },
      { id: "max", keys: ["m"], label: "Use full balance", run: () => !busy && part(100) },
      { id: "refresh", keys: ["u"], label: "Refresh quotes and balance", run: () => (refresh(), refreshBalances()) },
      { id: "swap", keys: ["mod+enter"], label: "Swap", run: () => !action.disabled && action.run?.() },
    ],
    { enabled: active && !picker }
  );

  const chartToken = isStable(tout.mint) && !isStable(tin.mint) ? tin : tout;

  return (
    <div className="tradeGrid">
      <section className="card swapCard" aria-label="Swap">
        <div className="swapBox">
          <div className="swapTop">
            <label htmlFor="swapAmount">You sell</label>
            {taker && (
              <span className="muted small">
                {balance != null ? (
                  <>
                    <Private>{fmtToken(toNum(balance, tin.decimals))}</Private> {tin.symbol}
                  </>
                ) : balanceError ? (
                  "balance unavailable"
                ) : (
                  "…"
                )}
                {[50, 100].map((p) => (
                  <button key={p} type="button" className="ghost tiny" disabled={!balance || busy} onClick={() => part(p)}>
                    {p === 100 ? "Max" : "Half"}
                  </button>
                ))}
              </span>
            )}
          </div>
          <div className="swapMain">
            <NumberField id="swapAmount" className="swapInput" value={amount} onChange={setAmount} decimalScale={tin.decimals} placeholder="0" disabled={busy} getInputRef={inputRef} />
            <TokenButton token={tin} onClick={() => setPicker("in")} disabled={busy} label="Token to sell" />
          </div>
          <div className="muted small">{inUsd ? fmtUsd(inUsd) : "\u00a0"}</div>
        </div>

        <button type="button" className="flipBtn" onClick={flip} disabled={busy} title="Flip tokens" aria-label="Flip tokens">
          ⇅
        </button>

        <div className="swapBox">
          <div className="swapTop">
            <span>You receive</span>
            {best && <span className="muted small">{best.state === "ready" ? "after swap fees" : "estimate"}</span>}
          </div>
          <div className="swapMain">
            <output className={`swapInput ${best ? "" : "muted"}`} htmlFor="swapAmount">
              {best ? fmtToken(outNum) : ctx && loading ? "…" : "0"}
            </output>
            <TokenButton token={tout} onClick={() => setPicker("out")} disabled={busy} label="Token to buy" />
          </div>
          <div className="muted small">
            {outUsd != null ? fmtUsd(outUsd) : "\u00a0"}
            {loss != null && Math.abs(loss) >= 0.01 && <span className={loss >= WARN_LOSS ? "neg" : ""}> ({fmtPct(-loss)})</span>}
          </div>
        </div>

        {risks.map((r) => (
          <p key={r} className="notice warn">
            ⚠ {r}
          </p>
        ))}
        {best && badPrice && (
          <label className="notice neg check">
            <input type="checkbox" checked={accepted === pairKey} onChange={(e) => setAccepted(e.target.checked ? pairKey : null)} />
            {unknownValue ? "There's no market price to compare this with. Swap anyway" : `You'd lose about ${fmtPct(loss, { sign: false, dp: 1 })} of the value. Swap anyway`}
          </label>
        )}

        <button type="button" className="primary swapBtn" disabled={!!action.disabled} onClick={action.run}>
          {action.label} {action.label === "Swap" && <Kbd combo="mod+enter" />}
        </button>

        {ctx && <QuoteDetails best={best} ranked={ranked} tin={tin} tout={tout} amount={raw} loading={loading && !busy} onRefresh={refresh} solPrice={solPrice} />}
        <SwapSettings slippageBps={slippageBps} speed={speed} disabled={busy} />
      </section>

      <MarketCard token={chartToken} active={active} />
      <SwapHistory wallet={taker} />

      {picker && <TokenPicker title={picker === "in" ? "Sell" : "Buy"} balances={balances} onPick={(t) => pick(picker, t)} onClose={() => setPicker(null)} />}
    </div>
  );
}

function TokenButton({ token, onClick, disabled, label }) {
  return (
    <button type="button" className="tokenBtn" onClick={onClick} disabled={disabled} aria-label={`${label}: ${token.symbol}`}>
      <TokenIcon token={token} size={22} /> {token.symbol} <span className="muted">▾</span>
    </button>
  );
}

const SLIPPAGES = ["auto", 10, 50, 100, 300];
const SPEEDS = [
  ["normal", "Normal"],
  ["fast", "Fast"],
  ["turbo", "Turbo"],
];

function SwapSettings({ slippageBps, speed, disabled }) {
  const custom = !SLIPPAGES.includes(slippageBps);
  return (
    <details className="swapSettings">
      <summary>
        Slippage <b>{slippageBps === "auto" ? "Auto" : `${slippageBps / 100}%`}</b> · Priority <b>{SPEEDS.find(([v]) => v === speed)?.[1]}</b>
      </summary>
      <div className="settingLine">
        <span>Max slippage</span>
        <div className="chipRow">
          {SLIPPAGES.map((s) => (
            <button key={s} type="button" disabled={disabled} className={`ghost tiny chipBtn ${s === slippageBps ? "on" : ""}`} onClick={() => setSettings({ slippageBps: s })}>
              {s === "auto" ? "Auto" : `${s / 100}%`}
            </button>
          ))}
          <NumberField
            className="input slipInput"
            value={custom ? String(slippageBps / 100) : ""}
            placeholder="Other %"
            decimalScale={2}
            max={20}
            step={0.1}
            disabled={disabled}
            aria-label="Custom slippage percent"
            onChange={(v) => setSettings({ slippageBps: Number(v) > 0 ? Math.min(2000, Math.round(Number(v) * 100)) || "auto" : "auto" })}
          />
        </div>
      </div>
      <div className="settingLine">
        <span>Priority fee</span>
        <div className="chipRow">
          {SPEEDS.map(([v, l]) => (
            <button key={v} type="button" disabled={disabled} className={`ghost tiny chipBtn ${v === speed ? "on" : ""}`} onClick={() => setSettings({ tradeSpeed: v })}>
              {l}
            </button>
          ))}
        </div>
      </div>
      <p className="muted tiny">Auto slippage adapts to the token. A higher priority fee helps when the network is busy; Jupiter sets its own.</p>
    </details>
  );
}
