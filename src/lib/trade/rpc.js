// RPC calls for trading. Reads use the RPC from Settings and fall back to the
// default one; signed transactions go to every endpoint at once.
import { getJson } from "../http";
import { DEFAULT_SETTINGS, getSettings } from "../settingsStore";

const JITO = "https://mainnet.block-engine.jito.wtf/api/v1/transactions";

let id = 0;
async function call(url, method, params, timeout) {
  const res = await getJson(url, { method: "POST", timeout, body: { jsonrpc: "2.0", id: ++id, method, params } });
  if (res.error) throw new Error(res.error.message || "RPC error");
  return res.result;
}

const readUrls = () => [...new Set([getSettings().solanaRpc, DEFAULT_SETTINGS.solanaRpc])];

export async function rpcRead(method, params, timeout = 6000) {
  let last;
  for (const url of readUrls()) {
    try {
      return await call(url, method, params, timeout);
    } catch (err) {
      last = err;
    }
  }
  throw last;
}

/** Send a signed transaction everywhere. Resolves if at least one endpoint took it. */
export function broadcast(base64) {
  return Promise.any(
    [...readUrls(), JITO].map((url) => call(url, "sendTransaction", [base64, { encoding: "base64", skipPreflight: true, maxRetries: 0 }], 6000))
  );
}
