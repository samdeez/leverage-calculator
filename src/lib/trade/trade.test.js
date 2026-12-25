import { describe, expect, it, vi } from "vitest";
import { SOL_MINT } from "../jupiter";
import { fromRaw, percentOf, toRaw } from "./amounts";
import { bestQuote, rankQuotes, runRound } from "./engine";
import { follow } from "./execute";
import { normalizeToken } from "./tokens";
import { base58, compileBuild, parseTx } from "./tx";
import { checkSimulation } from "./verify";
import { windowLimiter } from "../http";
import { axisPrice } from "../../components/charts/CandleChart";

const ME = "2gF2drQYrkXJGXCAgkubt4jD38QkfcC6q9MdoRfW6JYG";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const OTHER = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

describe("amounts", () => {
  it("converts exactly, without floating point", () => {
    expect(toRaw("0.1", 9)).toBe(100000000n);
    expect(toRaw("123456789.123456789", 9)).toBe(123456789123456789n);
    expect(toRaw("1.9999999", 6)).toBe(1999999n);
    expect(toRaw(".5", 6)).toBe(500000n);
    for (const bad of ["", ".", "abc", "-1", "1e9", null]) expect(toRaw(bad, 6)).toBe(0n);
    expect(fromRaw(1500000000n, 9)).toBe("1.5");
    expect(fromRaw(1n, 9)).toBe("0.000000001");
    expect(fromRaw(42n, 0)).toBe("42");
    expect(percentOf(101n, 50)).toBe(50n);
  });
});

/* A simulated swap of 1 SOL → 60 USDC. Account 0 is the wallet, 1 its USDC account. */
const bal = (accountIndex, mint, amount, owner = ME) => ({ accountIndex, mint, owner, uiTokenAmount: { amount: String(amount) } });
const swap = (over = {}) => ({
  tx: { keys: [ME, "ata", "pool"], signers: 1, instructions: [], ...over.tx },
  sim: {
    err: null,
    fee: 5000,
    unitsConsumed: 100000,
    preBalances: [3_000_000_000, 2_000_000, 0],
    postBalances: [1_999_995_000, 2_000_000, 1_000_000_000],
    preTokenBalances: [bal(1, USDC, 10_000_000)],
    postTokenBalances: [bal(1, USDC, 70_000_000)],
    innerInstructions: [],
    ...over.sim,
  },
  taker: ME,
  inMint: SOL_MINT,
  outMint: USDC,
  amount: 1_000_000_000n,
  minOut: 59_000_000n,
  ...over.ctx,
});

describe("checking a transaction before signing", () => {
  it("accepts an honest swap and reports what arrives and what it costs", () => {
    expect(checkSimulation(swap())).toMatchObject({ ok: true, out: 60_000_000n, networkLamports: 5000n, deposit: 0n });
  });
  it("counts a new token account as a refundable deposit, not a loss", () => {
    const r = checkSimulation(swap({ sim: { preBalances: [3_000_000_000, 0, 0], postBalances: [1_997_995_000, 2_000_000, 1_000_000_000], preTokenBalances: [], postTokenBalances: [bal(1, USDC, 60_000_000)] } }));
    expect(r).toMatchObject({ ok: true, networkLamports: 5000n, deposit: 2_000_000n });
  });
  it("doesn't count the refund of an old wrapped-SOL account as swap output", () => {
    const r = checkSimulation(
      swap({
        ctx: { inMint: USDC, outMint: SOL_MINT, amount: 60_000_000n, minOut: 990_000_000n },
        tx: { keys: [ME, "usdc", "wsol"], signers: 1, instructions: [] },
        sim: {
          preBalances: [1_000_000_000, 2_000_000, 2_000_000],
          postBalances: [2_001_995_000, 2_000_000, 0],
          preTokenBalances: [bal(1, USDC, 60_000_000), bal(2, SOL_MINT, 0)],
          postTokenBalances: [bal(1, USDC, 0)],
        },
      })
    );
    expect(r).toMatchObject({ ok: true, out: 1_000_000_000n });
  });
  it.each([
    ["fails on-chain", { sim: { err: { InstructionError: [2, { Custom: 6001 }] } } }, /simulation|slippage/],
    ["spends more SOL than entered", { sim: { postBalances: [1_900_000_000, 2_000_000, 0] } }, /cost/],
    ["pays out too little", { sim: { postTokenBalances: [bal(1, USDC, 60_000_000)] } }, /less than/],
    ["pays someone else", { sim: { postTokenBalances: [bal(1, USDC, 10_000_000), bal(2, USDC, 60_000_000, "thief")] } }, /less than/],
    ["takes another token", { sim: { preTokenBalances: [bal(1, USDC, 10_000_000), bal(2, OTHER, 5)] } }, /another token/],
    ["is for another wallet", { tx: { keys: ["thief", "ata", ME], signers: 1 } }, /your wallet/],
    ["hides its balance changes", { sim: { postTokenBalances: undefined } }, /balance/],
    ["approves a spender", { tx: { instructions: [{ programId: TOKEN, accounts: [1, 2, 0], data: Uint8Array.of(4, 1) }] } }, /control/],
    ["approves a spender through another program", { sim: { innerInstructions: [{ instructions: [{ programId: TOKEN, parsed: { type: "approve", info: { owner: ME } } }] }] } }, /control/],
    ["gives away a token account", { sim: { innerInstructions: [{ instructions: [{ programId: TOKEN, parsed: { type: "setAuthority", info: { authority: ME } } }] }] } }, /control/],
    ["reassigns the wallet", { tx: { instructions: [{ programId: "11111111111111111111111111111111", accounts: [0], data: Uint8Array.of(1, 0, 0, 0) }] } }, /owns your wallet/],
  ])("refuses a transaction that %s", (_, over, reason) => {
    const r = checkSimulation(swap(over));
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(reason);
  });
  it("refuses to sell more of a token than entered", () => {
    const r = checkSimulation(
      swap({
        ctx: { inMint: USDC, outMint: OTHER, amount: 10_000_000n, minOut: 1n },
        sim: { postBalances: [2_999_995_000, 2_000_000, 0], preTokenBalances: [bal(1, USDC, 30_000_000)], postTokenBalances: [bal(1, USDC, 0), bal(2, OTHER, 100)] },
      })
    );
    expect(r.reason).toMatch(/spend more/);
  });
});

describe("building a transaction from router instructions", () => {
  const price = new Uint8Array(9);
  price[0] = 3;
  new DataView(price.buffer).setBigUint64(1, 90_000_000n, true);
  const build = {
    computeBudgetInstructions: [{ programId: "ComputeBudget111111111111111111111111111111", accounts: [], data: btoa(String.fromCharCode(...price)) }],
    setupInstructions: [],
    swapInstruction: { programId: OTHER, accounts: [{ pubkey: ME, isSigner: true, isWritable: true }, { pubkey: USDC, isSigner: false, isWritable: false }], data: btoa("hi") },
    cleanupInstruction: null,
    otherInstructions: [],
    addressesByLookupTableAddress: null,
    blockhashWithMetadata: { blockhash: Array(32).fill(7), lastValidBlockHeight: 100 },
  };
  it("produces a transaction our own parser reads back", async () => {
    const tx = parseTx(await compileBuild(build, ME, { units: 200000 }));
    expect(tx.version).toBe(0);
    expect(tx.keys[0]).toBe(ME);
    expect(tx.blockhash).toBe(base58(new Uint8Array(32).fill(7)));
    expect(tx.instructions.map((i) => i.programId).at(-1)).toBe(OTHER);
    expect(new DataView(tx.instructions[0].data.slice().buffer).getUint32(1, true)).toBe(200000);
  });
  it("caps the priority fee", async () => {
    const tx = parseTx(await compileBuild(build, ME, { units: 1_000_000, maxPriorityLamports: 1_000_000 }));
    expect(new DataView(tx.instructions[1].data.slice().buffer).getBigUint64(1, true)).toBe(1_000_000n);
  });
  it("rejects cut-off transactions", () => {
    expect(() => parseTx(new Uint8Array([1, 2, 3]))).toThrow();
  });
});

describe("quote rounds", () => {
  const source = (id, out, opts = {}) => ({ id, name: id, quote: async () => (opts.fail ? Promise.reject(opts.fail) : { out, minOut: out, tx: new Uint8Array(1), via: "rpc", route: [], ...opts }) });
  const run = async (providers, verify) => {
    const quotes = {};
    await runRound({ taker: ME }, (q) => (quotes[q.id] = q), { providers, verify });
    return Object.values(quotes);
  };
  it("ranks by the simulated result, not the promise", async () => {
    const quotes = await run([source("liar", "200"), source("honest", "150")], async (_, __, min) => ({ ok: true, out: min === 200n ? 100n : 150n, networkLamports: 0n }));
    expect(bestQuote(quotes).id).toBe("honest");
  });
  it("never offers a quote that failed the check, however good", async () => {
    const quotes = await run([source("trap", "999"), source("fine", "1")], async (_, __, min) => (min === 999n ? { ok: false, reason: "no" } : { ok: true, out: 1n, networkLamports: 0n }));
    expect(bestQuote(quotes).id).toBe("fine");
    expect(quotes.find((q) => q.id === "trap")).toMatchObject({ state: "failed", reason: "no" });
  });
  it("doesn't offer anything unverified when the check itself is down", async () => {
    const quotes = await run([source("a", "5")], async () => Promise.reject(new Error("rpc down")));
    expect(bestQuote(quotes)).toBe(null);
  });
  it("takes network costs into account", () => {
    const q = (id, out, net) => ({ id, state: "ready", at: Date.now(), out, networkLamports: net });
    const quotes = [q("pricey", 1001n, 1000n), q("cheap", 1000n, 10n)];
    expect(rankQuotes(quotes, 0.1)[0].id).toBe("cheap");
    expect(rankQuotes(quotes, 0)[0].id).toBe("pricey");
  });
  it("won't offer an old quote", () => {
    expect(bestQuote([{ id: "a", state: "ready", at: Date.now() - 60000, out: 1n }])).toBe(null);
  });
  it("survives a source being down", async () => {
    const quotes = await run([source("down", "0", { fail: new TypeError("Failed to fetch") }), source("up", "3")], async () => ({ ok: true, out: 3n, networkLamports: 0n }));
    expect(bestQuote(quotes).id).toBe("up");
    expect(quotes.find((q) => q.id === "down").reason).toBe("Unreachable");
  });
});

describe("following a sent swap", () => {
  const fast = { every: 1, deadline: 60 };
  it("reports what the chain says", async () => {
    expect(await follow({ signature: "s" }, { ...fast, status: async () => "confirmed" })).toBe("confirmed");
    expect(await follow({ signature: "s" }, { ...fast, status: async () => "failed" })).toBe("failed");
  });
  it("says unknown, never failed, when it can't find out", async () => {
    expect(await follow({ signature: "s", blockhash: "b" }, { ...fast, status: async () => Promise.reject(new Error("down")), valid: async () => Promise.reject(new Error("down")) })).toBe("unknown");
  });
  it("only calls it expired after the blockhash was valid and then wasn't, twice", async () => {
    vi.useFakeTimers();
    const answers = [true, false, true, false, false];
    let asked = 0;
    const p = follow({ signature: "s", blockhash: "b" }, { status: async () => null, valid: async () => answers[asked++] ?? false });
    await vi.advanceTimersByTimeAsync(40000);
    expect(await p).toBe("expired");
    expect(asked).toBe(5);
    vi.useRealTimers();
  });
});

describe("request limiter", () => {
  it("lets quotes go before background work and drops cancelled ones", async () => {
    const limit = windowLimiter(() => 1, 20);
    const order = [];
    const gone = new AbortController();
    const jobs = [
      limit(() => order.push("first")),
      limit(() => order.push("background")),
      limit(() => order.push("cancelled"), { urgent: true, signal: gone.signal }).catch(() => {}),
      limit(() => order.push("quote"), { urgent: true }),
    ];
    gone.abort();
    await Promise.all(jobs);
    expect(order).toEqual(["first", "quote", "background"]);
  });
});

describe("token warnings", () => {
  it("warns about risky unverified tokens only", () => {
    expect(normalizeToken({ id: "x", isVerified: false, liquidity: 10, audit: { freezeAuthorityDisabled: false } }).warnings).toHaveLength(3);
    expect(normalizeToken({ id: "x", isVerified: true, audit: { freezeAuthorityDisabled: false } }).warnings).toEqual([]);
    expect(normalizeToken({ id: "x", icon: "javascript:alert(1)" }).icon).toBe(null);
  });
});

it("shortens tiny axis prices by counting zeros", () => {
  expect(axisPrice(0.0000020234)).toBe("0.0₅2023");
  expect(axisPrice(0.00000000001)).toBe("0.0₁₀1");
  expect(axisPrice(62.2)).toBe("62.2");
});
