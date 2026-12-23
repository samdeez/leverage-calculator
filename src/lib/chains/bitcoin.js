// Bitcoin via the public mempool.space API.
import { getJson } from "../http";

export async function fetchBitcoinRows(address) {
  const info = await getJson(`https://mempool.space/api/address/${address}`);
  const c = info.chain_stats || {};
  const m = info.mempool_stats || {};
  const net = (x) => (x.funded_txo_sum || 0) - (x.spent_txo_sum || 0);
  return {
    rows: [
      {
        id: "bitcoin:native",
        chain: "bitcoin",
        assetId: "native",
        symbol: "BTC",
        name: "Bitcoin",
        verified: true,
        cg: "bitcoin",
        liveSymbol: "BTC",
        amount: (net(c) + net(m)) / 1e8,
      },
    ],
  };
}
