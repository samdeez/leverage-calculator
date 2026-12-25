// Every swap is simulated before the wallet is asked to sign it. A quote is
// only usable if the simulation shows the wallet paying no more than the
// amount entered, receiving at least the promised minimum, and nothing else
// of theirs being touched.
import { SOL_MINT } from "../jupiter";
import { rpcRead } from "./rpc";
import { parseTx, toBase64 } from "./tx";

/** Most SOL a swap may take on top of the trade: network fee, tip and account deposits. */
export const MAX_NETWORK_LAMPORTS = 15_000_000n;

const TOKEN_PROGRAMS = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];
const SYSTEM = "11111111111111111111111111111111";
const FORBIDDEN_PROGRAMS = ["Stake11111111111111111111111111111111111111", "BPFLoaderUpgradeab1e11111111111111111111111"];

/**
 * What a transaction did to one wallet, from simulation or on-chain metadata.
 * `sol` counts the SOL held inside the wallet's token accounts too, so wrapped
 * SOL and refundable account deposits aren't mistaken for gains or costs.
 * `deposit` is how much SOL went into (or came back from) token accounts.
 */
export function walletDeltas(meta, keys, owner) {
  const lamports = (list, i) => BigInt(list[i] ?? 0);
  const at = keys.indexOf(owner);
  let sol = at === -1 ? 0n : lamports(meta.postBalances, at) - lamports(meta.preBalances, at);
  let deposit = 0n;
  const tokens = {};
  const mine = (list) => new Map((list || []).filter((b) => b.owner === owner).map((b) => [b.accountIndex, b]));
  const pre = mine(meta.preTokenBalances);
  const post = mine(meta.postTokenBalances);
  for (const i of new Set([...pre.keys(), ...post.keys()])) {
    const { mint } = pre.get(i) || post.get(i);
    // A closed account has no post entry; its SOL has moved to the wallet.
    const change = (post.has(i) ? lamports(meta.postBalances, i) : 0n) - lamports(meta.preBalances, i);
    sol += change;
    if (mint === SOL_MINT) continue;
    deposit += change;
    const units = (b) => BigInt(b?.uiTokenAmount.amount || 0);
    tokens[mint] = (tokens[mint] || 0n) + units(post.get(i)) - units(pre.get(i));
  }
  return { sol, tokens, deposit };
}

/** Instructions that hand over control of an account rather than swap. */
function findTakeover(tx, inner, taker) {
  for (const ix of tx.instructions) {
    const acts = ix.accounts.map((a) => tx.keys[a]);
    if (FORBIDDEN_PROGRAMS.includes(ix.programId)) return "It uses a program swaps don't need";
    // 4 approve, 6 setAuthority, 13 approveChecked
    if (TOKEN_PROGRAMS.includes(ix.programId) && [4, 6, 13].includes(ix.data[0]) && acts.includes(taker))
      return "It would give someone else control of your tokens";
    // 1 assign, 10 assignWithSeed
    if (ix.programId === SYSTEM && [1, 10].includes(ix.data[0]) && acts.includes(taker)) return "It would change who owns your wallet";
  }
  for (const group of inner || []) {
    for (const ix of group.instructions || []) {
      if (FORBIDDEN_PROGRAMS.includes(ix.programId)) return "It uses a program swaps don't need";
      const { type, info = {} } = ix.parsed || {};
      if (["approve", "approveChecked"].includes(type) && info.owner === taker) return "It would give someone else control of your tokens";
      if (type === "setAuthority" && info.authority === taker) return "It would give someone else control of your tokens";
      if (["assign", "assignWithSeed"].includes(type) && info.account === taker) return "It would change who owns your wallet";
    }
  }
  return null;
}

const explain = (err, logs) => {
  const text = `${JSON.stringify(err)} ${(logs || []).slice(-6).join(" ")}`;
  if (/insufficient (funds|lamports)|InsufficientFunds/i.test(text)) return "Not enough SOL or tokens to cover it";
  if (/slippage|0x1771|0x3e7f|15001/i.test(text)) return "Price moved past your slippage";
  return "Failed in simulation";
};

/**
 * Judge a simulation. Returns { ok, reason?, out, networkLamports, deposit, units }:
 * `out` is what the wallet actually receives.
 */
export function checkSimulation({ tx, sim, taker, inMint, outMint, amount, minOut }) {
  const units = Number(sim.unitsConsumed || 0);
  const fail = (reason) => ({ ok: false, reason, units });
  const at = tx.keys.indexOf(taker);
  if (at === -1 || at >= tx.signers) return fail("Not a transaction for your wallet");
  if (sim.err) return fail(explain(sim.err, sim.logs));
  if (!sim.preBalances || !sim.postBalances || !sim.preTokenBalances || !sim.postTokenBalances) return fail("Couldn't check balance changes");

  const takeover = findTakeover(tx, sim.innerInstructions, taker);
  if (takeover) return fail(takeover);

  const keys = [...tx.keys, ...(sim.loadedAddresses?.writable || []), ...(sim.loadedAddresses?.readonly || [])];
  const { sol, tokens, deposit } = walletDeltas(sim, keys, taker);
  const paysFee = at === 0;
  const fee = paysFee ? BigInt(sim.fee || 0) : 0n;

  for (const [mint, delta] of Object.entries(tokens)) {
    const allowed = mint === inMint ? amount : 0n;
    if (-delta > allowed) return fail(mint === inMint ? "It would spend more than you entered" : "It would take another token from your wallet");
  }

  // Selling SOL: anything beyond the amount is network cost. Buying SOL: tips
  // are already missing from what arrives, so only the fee is listed.
  let out;
  let networkLamports;
  if (outMint === SOL_MINT) {
    out = sol + fee;
    networkLamports = fee;
  } else {
    out = tokens[outMint] || 0n;
    networkLamports = -sol - (inMint === SOL_MINT ? amount : 0n);
  }
  if (networkLamports + deposit > MAX_NETWORK_LAMPORTS) return fail("Network cost is too high");
  if (out < minOut || out <= 0n) return fail("Pays less than it promised");
  return { ok: true, out, networkLamports: networkLamports > 0n ? networkLamports : 0n, deposit, units };
}

/** Simulate transaction bytes and judge the result. Throws if no RPC could simulate. */
export async function verifyTx(bytes, ctx, minOut) {
  const tx = parseTx(bytes);
  const res = await rpcRead("simulateTransaction", [
    toBase64(bytes),
    { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "processed", innerInstructions: true },
  ]);
  return checkSimulation({ tx, sim: res.value, taker: ctx.taker, inMint: ctx.inMint, outMint: ctx.outMint, amount: ctx.amount, minOut });
}
