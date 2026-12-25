// Sign, send and follow a swap until its fate is certain. The rule throughout:
// never report "failed" while it could still land, or people swap twice.
import { sleep } from "../http";
import { createIdbStore, uid } from "../idbStore";
import { jupExecute } from "../jupiter";
import { broadcast, rpcRead } from "./rpc";
import { base58, isSigned, parseTx, sameBytes, toBase64 } from "./tx";
import { walletDeltas } from "./verify";

/** [{ id, at, status, wallet, provider, inMint, outMint, inSymbol, outSymbol, inAmount, outAmount, signature, blockhash, error }] */
export const swapsStore = createIdbStore("swaps.v1", []);

const update = (id, patch) => swapsStore.set((list) => list.map((s) => (s.id === id ? { ...s, ...patch } : s)));

export class Rejected extends Error {}

const isRejection = (err) => err?.code === 4001 || /reject|denied|declin|cancel/i.test(err?.message || "");

async function signatureStatus(signature) {
  const res = await rpcRead("getSignatureStatuses", [[signature], { searchTransactionHistory: true }], 4000);
  const s = res?.value?.[0];
  if (!s) return null;
  if (s.err) return "failed";
  return ["confirmed", "finalized"].includes(s.confirmationStatus) ? "confirmed" : null;
}

/**
 * Follow a signature. Resolves "confirmed", "failed" (landed but reverted),
 * "expired" (can never land any more) or "unknown" (gave up looking).
 */
export async function follow({ signature, blockhash, resend }, { deadline = 100000, every = 800, status = signatureStatus, valid = blockhashValid } = {}) {
  const start = Date.now();
  let lastSend = start;
  let lastCheck = start;
  let seenValid = false;
  let invalid = 0;
  let expired = false;
  while (Date.now() - start < deadline) {
    const s = await status(signature).catch(() => null);
    if (s) return s;
    if (expired) {
      // One more look after expiry: it may have landed in the last valid block.
      await sleep(every * 3);
      const last = await status(signature).catch(() => "unknown");
      return last || "expired";
    }
    const now = Date.now();
    if (resend && now - lastSend > 2000) {
      lastSend = now;
      resend();
    }
    if (blockhash && now - lastCheck > 5000) {
      lastCheck = now;
      const ok = await valid(blockhash).catch(() => null);
      if (ok) seenValid = true;
      if (ok != null) invalid = ok ? 0 : invalid + 1;
      // A lagging RPC may not know a fresh blockhash yet, so one "no" isn't enough.
      expired = invalid >= 2 && (seenValid || now - start > 75000);
    }
    await sleep(every);
  }
  return "unknown";
}

async function blockhashValid(blockhash) {
  return (await rpcRead("isBlockhashValid", [blockhash, { commitment: "confirmed" }], 4000)).value;
}

/** What the wallet received, read from the landed transaction. */
async function received(signature, wallet, outMint, solMint) {
  for (let i = 0; i < 4; i++) {
    const t = await rpcRead("getTransaction", [signature, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 1 }]).catch(() => null);
    if (t?.meta) {
      const keys = [...t.transaction.message.accountKeys, ...(t.meta.loadedAddresses?.writable || []), ...(t.meta.loadedAddresses?.readonly || [])];
      const { sol, tokens } = walletDeltas(t.meta, keys, wallet);
      return outMint === solMint ? sol + (keys[0] === wallet ? BigInt(t.meta.fee) : 0n) : tokens[outMint] || 0n;
    }
    await sleep(1200);
  }
  return null;
}

// Jupiter codes that mean the transaction was refused or can no longer land.
const NOT_EXECUTED = [-1, -2, -3, -1002, -1003, -1004, -1005, -2002, -2003, -2004];

/** Jupiter lands its own transactions; resending the same one is safe. */
async function executeJupiter(signed, requestId) {
  for (let i = 0; ; i++) {
    try {
      return await jupExecute({ signedTransaction: toBase64(signed), requestId });
    } catch (err) {
      if (err.body?.code != null) return { status: "Failed", ...err.body };
      if (i >= 2) return null; // no answer: fall back to looking on-chain
      await sleep(700);
    }
  }
}

/**
 * Swap with a verified quote. `sign(bytes)` asks the wallet (see signWith).
 * Returns the finished record; throws Rejected if the user said no.
 */
export async function executeSwap({ quote, ctx, meta, sign, solMint }) {
  const original = parseTx(quote.tx);
  let answer;
  try {
    answer = await sign(quote.tx);
  } catch (err) {
    if (isRejection(err)) throw new Rejected("Cancelled in wallet");
    throw err;
  }
  const { signed } = answer;
  const tx = signed ? parseTx(signed) : original;
  if (signed) {
    const mine = tx.signatures[tx.keys.indexOf(ctx.taker)];
    if (!mine || !isSigned(mine)) throw new Error("The wallet didn't sign the swap");
  }
  const signature = answer.signature || (isSigned(tx.signatures[0]) ? base58(tx.signatures[0]) : null);
  const id = uid();
  const record = {
    id,
    at: Date.now(),
    status: "sending",
    wallet: ctx.taker,
    provider: quote.name,
    inMint: ctx.inMint,
    outMint: ctx.outMint,
    inAmount: String(ctx.amount),
    outAmount: String(quote.out),
    signature,
    blockhash: tx.blockhash,
    ...meta,
  };
  // Saved before sending, so a reload mid-swap still finds out what happened.
  swapsStore.set((list) => [record, ...list].slice(0, 200));
  const finish = (patch) => {
    update(id, patch);
    return { ...record, ...patch };
  };

  // The wallet already sent it; only its outcome is left to find out.
  if (!signed) return settle(record, finish, null, solMint);

  // Some wallets add safety checks to the transaction. Jupiter only lands its
  // own unmodified ones, so those are sent like any other source's.
  const modified = !sameBytes(original.message, tx.message);
  const complete = tx.signatures.every(isSigned);
  if (quote.via === "jupiter" && !(modified && complete)) {
    const res = await executeJupiter(signed, quote.requestId);
    if (res?.status === "Success") {
      return finish({ status: "confirmed", signature: res.signature, outAmount: res.totalOutputAmount || record.outAmount, tookMs: Date.now() - record.at });
    }
    if (res && NOT_EXECUTED.includes(res.code)) return finish({ status: "expired", error: res.error });
    const sig = res?.signature || signature;
    if (!sig) return finish({ status: "unknown" });
    update(id, { signature: sig });
    return settle({ ...record, signature: sig }, finish, null, solMint);
  }

  const wire = toBase64(signed);
  const resend = () => broadcast(wire).catch(() => {});
  // Even if every endpoint errors, one may have passed it on, so keep following.
  await resend();
  return settle(record, finish, resend, solMint);
}

async function settle(record, finish, resend, solMint) {
  const status = await follow({ signature: record.signature, blockhash: record.blockhash, resend });
  const tookMs = Date.now() - record.at;
  if (status !== "confirmed") return finish({ status });
  const result = finish({ status, tookMs });
  const got = await received(record.signature, record.wallet, record.outMint, solMint);
  return got && got > 0n ? finish({ status, tookMs, outAmount: String(got) }) : result;
}

/** After a reload: look up swaps whose outcome we never saw. */
export async function resumeSwaps(solMint) {
  await swapsStore.ready;
  for (const s of swapsStore.get().filter((x) => x.status === "sending" || x.status === "unknown")) {
    if (!s.signature) {
      update(s.id, { status: "unknown" });
      continue;
    }
    settle(s, (patch) => update(s.id, Date.now() - s.at > 180000 ? { ...patch, tookMs: undefined } : patch), null, solMint).catch(() => {});
  }
}
