// Wallet connection through the Wallet Standard: every Solana browser wallet
// that supports it announces itself to the page, so none is hard-coded here.
// The app only ever receives the public address and signed transactions.
import { useSyncExternalStore } from "react";
import { getWallets } from "@wallet-standard/app";
import { lsGet, lsSet } from "../storage";
import { base58 } from "./tx";

const LAST = "levcal:wallet.v1";
const CHAIN = "solana:mainnet";
const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
export const isAndroid = /Android/i.test(ua);
export const isIos = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
export const isMobile = isAndroid || isIos;

let state = { wallets: [], wallet: null, account: null, connecting: null };
const listeners = new Set();
const set = (patch) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};
const subscribe = (l) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const getWallet = () => state;
export const useWallet = () => useSyncExternalStore(subscribe, getWallet, getWallet);

const supportsV0 = (w, feature) => !!w.features[feature]?.supportedTransactionVersions?.includes(0);
const canSign = (w) => supportsV0(w, "solana:signTransaction");

export const usable = (w) =>
  w.chains.some((c) => c.startsWith("solana:")) &&
  !!w.features["standard:connect"] &&
  (canSign(w) || supportsV0(w, "solana:signAndSendTransaction"));

/** Some phone wallets only sign and send in one step, so they can't co-sign. */
export const sendsItself = (w) => !!w && !canSign(w);

const pickAccount = (accounts) => accounts.find((a) => a.chains.some((c) => c.startsWith("solana:"))) || null;

let stopEvents = null;

function adopt(wallet, account) {
  stopEvents?.();
  // Follow account switches and disconnects made inside the wallet itself.
  stopEvents =
    wallet.features["standard:events"]?.on("change", ({ accounts }) => {
      if (!accounts || state.wallet !== wallet) return;
      const next = pickAccount(accounts);
      if (next) set({ account: next });
      else forget();
    }) || null;
  set({ wallet, account, connecting: null });
  lsSet(LAST, wallet.name);
}

function forget() {
  stopEvents?.();
  stopEvents = null;
  lsSet(LAST, null);
  set({ wallet: null, account: null, connecting: null });
}

export async function connect(wallet, { silent = false } = {}) {
  if (!silent) set({ connecting: wallet.name });
  try {
    const { accounts } = await wallet.features["standard:connect"].connect(silent ? { silent: true } : undefined);
    const account = pickAccount(accounts.length ? accounts : wallet.accounts);
    if (!account) {
      if (silent) return false;
      throw new Error("No Solana account in this wallet");
    }
    adopt(wallet, account);
    return true;
  } catch (err) {
    if (!silent) {
      set({ connecting: null });
      throw err;
    }
    return false;
  }
}

export async function disconnect() {
  const { wallet } = state;
  forget();
  await wallet?.features["standard:disconnect"]?.disconnect().catch(() => {});
}

/**
 * Ask the connected wallet to sign, as the account the swap was built for.
 * Returns { signed } bytes to send, or { signature } if the wallet sent it.
 */
export async function signWith(address, bytes) {
  const { wallet, account } = state;
  if (!wallet || account?.address !== address) throw new Error("The connected account changed. Check the swap and try again.");
  const input = { account, transaction: bytes, chain: CHAIN };
  if (sendsItself(wallet)) {
    const [res] = await wallet.features["solana:signAndSendTransaction"].signAndSendTransaction({ ...input, options: { skipPreflight: true } });
    return { signature: base58(new Uint8Array(res.signature)) };
  }
  const [res] = await wallet.features["solana:signTransaction"].signTransaction(input);
  return { signed: new Uint8Array(res.signedTransaction) };
}

let started = false;
export function startWallets() {
  if (started || typeof window === "undefined") return;
  started = true;
  const registry = getWallets();
  let tried = false;
  const refresh = () => {
    const seen = new Set();
    set({ wallets: registry.get().filter((w) => usable(w) && !seen.has(w.name) && seen.add(w.name)) });
    // Wallets register at different moments, so look for the last one each time.
    const last = !tried && !state.wallet && state.wallets.find((w) => w.name === lsGet(LAST, null));
    if (last) {
      tried = true;
      connect(last, { silent: true });
    }
  };
  registry.on("register", refresh);
  registry.on("unregister", refresh);
  refresh();
  if (isAndroid) registerAndroid().catch(() => {});
}

/** Android: talk to any installed wallet app directly from Chrome. */
async function registerAndroid() {
  const m = await import("@solana-mobile/wallet-standard-mobile");
  m.registerMwa({
    appIdentity: { name: "Levcal", uri: window.location.origin, icon: `${import.meta.env.BASE_URL}logo192.png`.replace(/^\//, "") },
    authorizationCache: m.createDefaultAuthorizationCache(),
    chains: [CHAIN],
    chainSelector: m.createDefaultChainSelector(),
    onWalletNotFound: m.createDefaultWalletNotFoundHandler(),
  });
}

/** Phones without a wallet in the browser: reopen this page inside a wallet app. */
export function walletAppLinks(url = window.location.href.split("#")[0]) {
  const u = encodeURIComponent(url);
  const ref = encodeURIComponent(new URL(url).origin);
  return [
    { name: "Phantom", href: `https://phantom.app/ul/browse/${u}?ref=${ref}` },
    { name: "Solflare", href: `https://solflare.com/ul/v1/browse/${u}?ref=${ref}` },
    { name: "Backpack", href: `https://backpack.app/ul/v1/browse/${u}?ref=${ref}` },
  ];
}

export const GET_WALLETS = [
  { name: "Phantom", href: "https://phantom.com/download" },
  { name: "Solflare", href: "https://solflare.com/download" },
  { name: "Backpack", href: "https://backpack.app/download" },
];
