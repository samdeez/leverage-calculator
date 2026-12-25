// Quote sources. Each returns the same shape, with a ready-to-sign transaction
// when `ctx.taker` is set:
//   { out, minOut, tx: Uint8Array|null, via: "jupiter"|"rpc", requestId?, route: [label], rebuild? }
// ctx: { inMint, outMint, amount: BigInt, taker, slippageBps: number|"auto", speed, inAccount, signal }
import { getJson } from "../http";
import { SOL_MINT, jupTrade } from "../jupiter";
import { compileBuild, fromBase64, fromHex } from "./tx";

const NATIVE_SOL = "11111111111111111111111111111111";
// Jupiter's router needs some wallet even for a plain quote.
const NOBODY = "1nc1nerator11111111111111111111111111111111";
const FALLBACK_SLIPPAGE = 50;

const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v != null && v !== "")).toString();
const labels = (list) => [...new Set(list.filter(Boolean))];

class NoRoute extends Error {}

/** Jupiter's own competition between Metis, JupiterZ market makers, DFlow and OKX. */
async function jupiter(ctx) {
  const d = await jupTrade(
    `/swap/v2/order?${qs({
      inputMint: ctx.inMint,
      outputMint: ctx.outMint,
      amount: ctx.amount,
      taker: ctx.taker,
      slippageBps: ctx.slippageBps === "auto" ? null : ctx.slippageBps,
    })}`,
    { signal: ctx.signal }
  );
  if (ctx.taker && !d.transaction) throw new Error(d.errorMessage || d.error || "No transaction offered");
  return {
    out: d.outAmount,
    minOut: d.otherAmountThreshold,
    tx: d.transaction ? fromBase64(d.transaction) : null,
    via: "jupiter",
    requestId: d.requestId,
    makerSigned: d.router === "jupiterz",
    route: labels([{ metis: "Metis", jupiterz: "JupiterZ", dflow: "DFlow", okx: "OKX" }[d.router], ...(d.routePlan || []).map((r) => r.swapInfo?.label)]),
  };
}

const PERCENTILE = { normal: "medium", fast: "high", turbo: "veryHigh" };

/** Jupiter's router without Jupiter's swap fee. We assemble and send it ourselves. */
async function jupiterDirect(ctx) {
  const d = await jupTrade(
    `/swap/v2/build?${qs({
      inputMint: ctx.inMint,
      outputMint: ctx.outMint,
      amount: ctx.amount,
      taker: ctx.taker || NOBODY,
      slippageBps: ctx.slippageBps === "auto" ? "rtse" : ctx.slippageBps,
      computeUnitPricePercentile: PERCENTILE[ctx.speed],
    })}`,
    { signal: ctx.signal }
  );
  return {
    out: d.outAmount,
    minOut: d.otherAmountThreshold,
    tx: ctx.taker ? await compileBuild(d, ctx.taker) : null,
    // Once simulated, ask for only the compute it needs: that lowers the fee.
    rebuild: ctx.taker ? (units) => compileBuild(d, ctx.taker, { units }) : null,
    via: "rpc",
    route: labels((d.routePlan || []).flatMap((r) => [r.swapInfo?.label])),
  };
}

async function dflow(ctx) {
  // DFlow's rate-limited developer endpoint: its production one needs a key and
  // refuses browsers, so using it would take a server in between.
  const d = await getJson(
    `https://dev-quote-api.dflow.net/order?${qs({
      inputMint: ctx.inMint,
      outputMint: ctx.outMint,
      amount: ctx.amount,
      userPublicKey: ctx.taker,
      slippageBps: ctx.slippageBps,
      prioritizationFeeLamports: ctx.taker ? PERCENTILE[ctx.speed] : null,
    })}`,
    { signal: ctx.signal, timeout: 8000 }
  );
  if (d.executionMode && d.executionMode !== "sync") throw new Error("Needs several transactions");
  if (ctx.taker && !d.transaction) throw new Error("No transaction offered");
  return {
    out: d.outAmount,
    minOut: d.minOutAmount ?? d.otherAmountThreshold,
    tx: d.transaction ? fromBase64(d.transaction) : null,
    via: "rpc",
    route: labels((d.routePlan || []).map((r) => r.venue)),
  };
}

const RAYDIUM = "https://transaction-v1.raydium.io";
let raydiumFee = null; // { at, data }
async function raydiumPriority(speed) {
  if (!raydiumFee || Date.now() - raydiumFee.at > 60000) {
    const res = await getJson("https://api-v3.raydium.io/main/auto-fee", { timeout: 4000 }).catch(() => null);
    raydiumFee = { at: Date.now(), data: res?.data?.default || {} };
  }
  const price = Number(raydiumFee.data[{ normal: "m", fast: "h", turbo: "vh" }[speed]]) || 50000;
  return String(Math.min(price, 5_000_000));
}

async function raydium(ctx) {
  const quote = await getJson(
    `${RAYDIUM}/compute/swap-base-in?${qs({
      inputMint: ctx.inMint,
      outputMint: ctx.outMint,
      amount: ctx.amount,
      slippageBps: ctx.slippageBps === "auto" ? FALLBACK_SLIPPAGE : ctx.slippageBps,
      txVersion: "V0",
    })}`,
    { signal: ctx.signal, timeout: 8000 }
  );
  if (!quote.success) throw new NoRoute(/ROUTE/.test(quote.msg) ? "No route" : quote.msg);
  let tx = null;
  if (ctx.taker) {
    const built = await getJson(`${RAYDIUM}/transaction/swap-base-in`, {
      method: "POST",
      signal: ctx.signal,
      timeout: 8000,
      body: {
        wallet: ctx.taker,
        swapResponse: quote,
        txVersion: "V0",
        computeUnitPriceMicroLamports: await raydiumPriority(ctx.speed),
        wrapSol: ctx.inMint === SOL_MINT,
        unwrapSol: ctx.outMint === SOL_MINT,
        ...(ctx.inMint === SOL_MINT ? {} : { inputAccount: ctx.inAccount }),
      },
    });
    if (!built.success) throw new Error(built.msg || "No transaction offered");
    if (built.data.length !== 1) throw new Error("Needs several transactions");
    tx = fromBase64(built.data[0].transaction);
  }
  return { out: quote.data.outputAmount, minOut: quote.data.otherAmountThreshold, tx, via: "rpc", route: ["Raydium"] };
}

async function debridge(ctx) {
  const token = (m) => (m === SOL_MINT ? NATIVE_SOL : m);
  const common = {
    chainId: 7565164,
    tokenIn: token(ctx.inMint),
    tokenInAmount: ctx.amount,
    tokenOut: token(ctx.outMint),
    slippage: ctx.slippageBps === "auto" ? "auto" : ctx.slippageBps / 100,
  };
  const url = ctx.taker
    ? `transaction?${qs({ ...common, tokenOutRecipient: ctx.taker, senderAddress: ctx.taker, srcChainPriorityLevel: ctx.speed === "normal" ? "normal" : "aggressive" })}`
    : `estimation?${qs(common)}`;
  const d = await getJson(`https://dln.debridge.finance/v1.0/chain/${url}`, { signal: ctx.signal, timeout: 8000 });
  const out = d.tokenOut || d.estimation?.tokenOut;
  return { out: out.amount, minOut: out.minAmount, tx: d.tx?.data ? fromHex(d.tx.data) : null, via: "rpc", route: ["deBridge"] };
}

export const PROVIDERS = [
  { id: "jupiter", name: "Jupiter", quote: jupiter },
  { id: "jupiter-direct", name: "Jupiter Router", quote: jupiterDirect },
  { id: "dflow", name: "DFlow", quote: dflow },
  { id: "raydium", name: "Raydium", quote: raydium },
  { id: "debridge", name: "deBridge", quote: debridge },
];

/** Short, plain reason a source has no usable quote. */
export function quoteError(err) {
  if (err instanceof NoRoute) return err.message;
  if (err.name === "AbortError") return "Too slow";
  if (err.status === 429) return "Rate limited";
  const text = `${JSON.stringify(err.body || "")} ${err.message}`;
  if (/route[_ ]not[_ ]found|no.?route|not tradable|could not find any route|ROUTE_NOT_FOUND/i.test(text)) return "No route";
  if (err.status >= 400) return "Unavailable";
  return err instanceof TypeError ? "Unreachable" : err.message;
}
