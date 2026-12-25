// Exact balances of the connected wallet, in smallest units.
import { SOL_MINT, jupTrade } from "../jupiter";
import { DEFAULT_SETTINGS, getSettings } from "../settingsStore";
import { rpcRead } from "./rpc";

const PROGRAMS = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];

// Swaps spend from one token account, so each mint reports its largest one.
function largest(rows) {
  const tokens = {};
  for (const r of rows) {
    if (r.frozen || r.raw <= 0n) continue;
    if (!tokens[r.mint] || r.raw > tokens[r.mint].raw) tokens[r.mint] = { raw: r.raw, decimals: r.decimals, account: r.account };
  }
  return tokens;
}

async function fromRpc(address) {
  const [sol, ...lists] = await Promise.all([
    rpcRead("getBalance", [address, { commitment: "confirmed" }]),
    ...PROGRAMS.map((programId) => rpcRead("getTokenAccountsByOwner", [address, { programId }, { encoding: "jsonParsed", commitment: "confirmed" }])),
  ]);
  const rows = lists.flatMap((l) =>
    l.value.map(({ pubkey, account }) => {
      const { info } = account.data.parsed;
      return { mint: info.mint, raw: BigInt(info.tokenAmount.amount), decimals: info.tokenAmount.decimals, account: pubkey, frozen: info.state === "frozen" };
    })
  );
  return { lamports: BigInt(sol.value), tokens: largest(rows) };
}

async function fromJupiter(address) {
  const res = await jupTrade(`/ultra/v1/holdings/${address}`);
  const rows = Object.entries(res.tokens || {}).flatMap(([mint, accounts]) =>
    accounts.map((a) => ({ mint, raw: BigInt(a.amount), decimals: a.decimals, account: a.account, frozen: a.isFrozen }))
  );
  return { lamports: BigInt(res.amount || 0), tokens: largest(rows) };
}

/** { lamports, tokens: { [mint]: { raw, decimals, account } } } */
export async function fetchTradeBalances(address) {
  // The default RPC refuses token queries; Jupiter answers both in one call.
  if (getSettings().solanaRpc !== DEFAULT_SETTINGS.solanaRpc) {
    try {
      return await fromRpc(address);
    } catch {
      /* fall through */
    }
  }
  return fromJupiter(address);
}

/** Spendable balance of a mint. SOL means native SOL. */
export const balanceOf = (b, mint) => (!b ? null : mint === SOL_MINT ? b.lamports : b.tokens[mint]?.raw ?? 0n);
