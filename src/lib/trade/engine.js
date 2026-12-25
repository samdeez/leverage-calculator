// Asks every source at once, checks each transaction, and ranks what survives
// by what the wallet ends up with after network costs.
import { PROVIDERS, quoteError } from "./providers";
import { parseTx } from "./tx";
import { verifyTx } from "./verify";

/** Quotes older than this aren't offered for signing. */
export const QUOTE_TTL = 25000;

/**
 * Run one round. `onQuote(quote)` fires as each source answers and again when
 * its simulation is done. Never rejects.
 * quote: { id, name, at, state: "checking"|"ready"|"quote"|"failed", out, minOut, ... }
 */
export async function runRound(ctx, onQuote, { providers = PROVIDERS, verify = verifyTx } = {}) {
  await Promise.all(
    providers.map(async (p) => {
      const base = { id: p.id, name: p.name, at: Date.now() };
      const emit = (q) => !ctx.signal?.aborted && onQuote({ ...base, ...q });
      let q;
      try {
        const raw = await p.quote(ctx);
        q = { ...raw, out: BigInt(raw.out), minOut: BigInt(raw.minOut) };
        if (q.out <= 0n) throw new Error("No route");
      } catch (err) {
        return emit({ state: "failed", reason: quoteError(err) });
      }
      if (!ctx.taker) return emit({ ...q, state: "quote" });
      emit({ ...q, state: "checking" });
      try {
        const v = await verify(q.tx, ctx, q.minOut);
        if (!v.ok) return emit({ ...q, state: "failed", reason: v.reason });
        let { tx } = q;
        // The split between pools is decided on-chain, so leave generous room.
        if (q.rebuild && v.units) tx = await q.rebuild(Math.min(1_400_000, Math.ceil(v.units * 1.4) + 20000)).catch(() => q.tx);
        emit({ ...q, tx, state: "ready", quoted: q.out, out: v.out, networkLamports: v.networkLamports, deposit: v.deposit });
      } catch {
        emit({ ...q, state: "failed", reason: "Couldn't be checked" });
      }
    })
  );
}

/**
 * Order quotes best first. `lamportValue` is how much of the output token one
 * lamport is worth (smallest units), so a slightly better price that costs
 * more in fees doesn't win. Usable quotes come before pending and failed ones.
 */
export function rankQuotes(quotes, lamportValue = 0) {
  const tier = { ready: 0, quote: 0, checking: 1, failed: 2 };
  const net = (q) => (q.out == null ? 0 : Number(q.out) - Number(q.networkLamports || 0n) * lamportValue);
  return [...quotes].sort((a, b) => tier[a.state] - tier[b.state] || net(b) - net(a));
}

/** Whether the user's signature alone is enough to send this quote. */
export const soleSigner = (q) => !q.tx || parseTx(q.tx).signers === 1;

/** The quote to sign: verified, fresh and first in the ranking. */
export function bestQuote(quotes, lamportValue, now = Date.now()) {
  const top = rankQuotes(quotes, lamportValue)[0];
  return top && (top.state === "ready" || top.state === "quote") && now - top.at < QUOTE_TTL ? top : null;
}
