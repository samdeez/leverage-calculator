import React, { useEffect, useState } from "react";
import { Kbd, Modal } from "../../components/ui";
import { useToast } from "../../context/Toast";
import { useHotkeys } from "../../hooks/useHotkeys";
import { shortAddr } from "../../lib/format";
import { createWallet, portfoliosStore, walletsStore } from "../../lib/portfolioStore";
import { syncWallets } from "../../lib/portfolioSync";
import { GET_WALLETS, connect, disconnect, isMobile, startWallets, useWallet, walletAppLinks } from "../../lib/trade/wallet";

const MWA = "Mobile Wallet Adapter";

// Lets the swap button open the same dialog.
const openers = new Set();
export const openWalletDialog = () => openers.forEach((fn) => fn());

export default function WalletButton() {
  const { wallet, account, connecting } = useWallet();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    startWallets();
    const fn = () => setOpen(true);
    openers.add(fn);
    return () => openers.delete(fn);
  }, []);
  useHotkeys("Global", [{ id: "wallet", keys: ["k"], label: "Connect wallet / wallet menu", run: () => setOpen(true) }]);

  return (
    <>
      <button type="button" className={`walletBtn ${account ? "on" : ""}`} onClick={() => setOpen(true)}>
        {account ? (
          <>
            <img src={wallet.icon} alt="" width="16" height="16" /> {shortAddr(account.address)}
          </>
        ) : connecting ? (
          "Connecting…"
        ) : (
          <>
            Connect<span className="wide"> wallet</span> <Kbd combo="k" />
          </>
        )}
      </button>
      {open && <WalletDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function WalletDialog({ onClose }) {
  const { wallets, wallet, account, connecting } = useWallet();
  const tracked = walletsStore.use();
  const toast = useToast();

  const pick = async (w) => {
    try {
      await connect(w);
      toast(`${w.name} connected`, "ok");
      onClose();
    } catch (err) {
      toast(/reject|denied|cancel/i.test(err.message || "") ? "Connection cancelled" : err.message || "Couldn't connect", "warn", 4000);
    }
  };

  if (account) {
    const isTracked = tracked.some((w) => w.address === account.address);
    return (
      <Modal title={wallet.name} onClose={onClose}>
        <p className="walletAddress">{account.address}</p>
        <div className="actionRow">
          <button type="button" onClick={() => navigator.clipboard?.writeText(account.address).then(() => toast("Address copied"))}>
            Copy address
          </button>
          <button
            type="button"
            disabled={isTracked}
            onClick={() => {
              const w = createWallet({ portfolioId: portfoliosStore.get()[0].id, family: "solana", address: account.address, label: wallet.name });
              syncWallets([w.id]);
              toast("Added to your portfolio", "ok");
            }}
          >
            {isTracked ? "In your portfolio" : "Add to portfolio"}
          </button>
          <button type="button" className="ghost danger" onClick={() => (disconnect(), onClose())}>
            Disconnect
          </button>
        </div>
      </Modal>
    );
  }

  // Inside a wallet's own browser that wallet is listed, so no links are needed.
  const appLinks = isMobile && !wallets.some((w) => w.name !== MWA);
  return (
    <Modal title="Connect a Solana wallet" onClose={onClose}>
      {wallets.length > 0 && (
        <ul className="walletList">
          {wallets.map((w) => (
            <li key={w.name}>
              <button type="button" disabled={!!connecting} onClick={() => pick(w)}>
                <img src={w.icon} alt="" width="28" height="28" />
                <span>{w.name === MWA ? "Wallet app on this phone" : w.name}</span>
                <small className="muted">{connecting === w.name ? "Approve in wallet…" : "Detected"}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      {appLinks && (
        <>
          <p className="muted small">{wallets.length ? "Or open" : "Open"} Levcal inside your wallet app:</p>
          <div className="actionRow">
            {walletAppLinks().map((l) => (
              <a key={l.name} className="ghost" href={l.href}>
                {l.name}
              </a>
            ))}
          </div>
        </>
      )}
      {!isMobile && wallets.length === 0 && (
        <>
          <p>No Solana wallet found in this browser. Any wallet that supports the Wallet Standard will show up here once installed.</p>
          <div className="actionRow">
            {GET_WALLETS.map((l) => (
              <a key={l.name} className="ghost" href={l.href} target="_blank" rel="noreferrer">
                Get {l.name}
              </a>
            ))}
          </div>
        </>
      )}
      <p className="muted tiny">Levcal only sees your public address. Every swap needs your approval in the wallet, and your keys never leave it.</p>
    </Modal>
  );
}
