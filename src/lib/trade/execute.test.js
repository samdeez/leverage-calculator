import { beforeEach, describe, expect, it, vi } from "vitest";

const jupExecute = vi.hoisted(() => vi.fn());
const broadcast = vi.hoisted(() => vi.fn(async () => "ok"));
const rpcRead = vi.hoisted(() => vi.fn());
vi.mock("../jupiter", async (original) => ({ ...(await original()), jupExecute }));
vi.mock("./rpc", () => ({ broadcast, rpcRead }));

import { SOL_MINT } from "../jupiter";
import { Rejected, executeSwap, swapsStore } from "./execute";
import { compileBuild } from "./tx";

const ME = "2gF2drQYrkXJGXCAgkubt4jD38QkfcC6q9MdoRfW6JYG";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const build = {
  swapInstruction: { programId: USDC, accounts: [{ pubkey: ME, isSigner: true, isWritable: true }], data: "" },
  blockhashWithMetadata: { blockhash: Array(32).fill(7), lastValidBlockHeight: 1 },
};
const signed = (bytes) => {
  const t = new Uint8Array(bytes);
  t.fill(9, 1, 65);
  return { signed: t };
};
const run = async (over = {}, sign = async (b) => signed(b)) =>
  executeSwap({
    quote: { name: "Q", tx: await compileBuild(build, ME), out: 5n, via: "rpc", ...over },
    ctx: { taker: ME, inMint: SOL_MINT, outMint: USDC, amount: 1n },
    meta: {},
    sign,
    solMint: SOL_MINT,
  });

beforeEach(() => {
  swapsStore.set([]);
  jupExecute.mockReset();
  broadcast.mockClear();
  rpcRead.mockReset();
  rpcRead.mockImplementation(async (method) => {
    if (method === "getSignatureStatuses") return { value: [{ confirmationStatus: "confirmed", err: null }] };
    if (method === "getTransaction")
      return {
        transaction: { message: { accountKeys: [ME, "ata"] } },
        meta: { fee: 5000, preBalances: [10, 0], postBalances: [5, 0], preTokenBalances: [], postTokenBalances: [{ accountIndex: 1, owner: ME, mint: USDC, uiTokenAmount: { amount: "777" } }] },
      };
    return null;
  });
});

describe("executing a swap", () => {
  it("sends it, confirms it and records what really arrived", async () => {
    expect(await run()).toMatchObject({ status: "confirmed", outAmount: "777" });
    expect(broadcast).toHaveBeenCalledTimes(1);
    expect(swapsStore.get()).toHaveLength(1);
  });
  it("sends and records nothing when the user declines", async () => {
    await expect(run({}, async () => Promise.reject(new Error("User rejected the request.")))).rejects.toBeInstanceOf(Rejected);
    expect(broadcast).not.toHaveBeenCalled();
    expect(swapsStore.get()).toHaveLength(0);
  });
  it("reports a swap that landed but reverted", async () => {
    rpcRead.mockImplementation(async () => ({ value: [{ err: { InstructionError: [] } }] }));
    expect((await run()).status).toBe("failed");
  });
  it("lands Jupiter's transactions through Jupiter", async () => {
    jupExecute.mockResolvedValue({ status: "Success", signature: "sig", totalOutputAmount: "6" });
    expect(await run({ via: "jupiter", requestId: "r" })).toMatchObject({ status: "confirmed", signature: "sig", outAmount: "6" });
    expect(broadcast).not.toHaveBeenCalled();
  });
  it("says not executed when Jupiter refused it", async () => {
    jupExecute.mockResolvedValue({ status: "Failed", code: -2004, error: "Swap rejected" });
    expect((await run({ via: "jupiter" })).status).toBe("expired");
  });
  it("checks the chain when Jupiter reports failure but it may have landed", async () => {
    jupExecute.mockResolvedValue({ status: "Failed", code: -1001 });
    expect((await run({ via: "jupiter" })).status).toBe("confirmed");
  });
  it("sends a transaction itself when the wallet changed it", async () => {
    const changed = async (b) => {
      const s = signed(b);
      s.signed[s.signed.length - 2] ^= 1;
      return s;
    };
    expect((await run({ via: "jupiter" }, changed)).status).toBe("confirmed");
    expect(jupExecute).not.toHaveBeenCalled();
    expect(broadcast).toHaveBeenCalled();
  });
  it("only follows along when the wallet sends by itself", async () => {
    expect(await run({}, async () => ({ signature: "walletSig" }))).toMatchObject({ status: "confirmed", signature: "walletSig" });
    expect(broadcast).not.toHaveBeenCalled();
  });
});
