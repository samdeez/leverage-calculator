import { useCallback, useEffect, useRef, useState } from "react";
import { sleep } from "../../lib/http";
import { getSettings } from "../../lib/settingsStore";
import { QUOTE_TTL, runRound } from "../../lib/trade/engine";

// Each round uses two of Jupiter's 5 keyless (10 with a free key) requests per 10s.
const interval = () => (getSettings().jupiterKey ? 5000 : 10000);

/**
 * Keeps quotes for `ctx` fresh while the page is visible. A new ctx.key starts
 * over; `paused` (while signing) freezes what's on screen.
 */
export function useQuotes(ctx, paused) {
  const [state, setState] = useState({ key: null, quotes: {}, loading: false });
  const [nonce, setNonce] = useState(0);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const key = ctx?.key ?? null;

  useEffect(() => {
    if (paused) return undefined;
    if (!key) {
      setState({ key: null, quotes: {}, loading: false });
      return undefined;
    }
    const ctrl = new AbortController();
    const { signal } = ctrl;
    setState((s) => (s.key === key ? s : { key, quotes: {}, loading: true }));

    const onQuote = (q) =>
      setState((s) => {
        const old = s.quotes[q.id];
        // Keep the last good quote on screen until its replacement is checked.
        if (q.state === "checking" && old?.state === "ready" && Date.now() - old.at < QUOTE_TTL) return s;
        return { ...s, quotes: { ...s.quotes, [q.id]: q } };
      });

    (async () => {
      await sleep(nonce ? 0 : 250); // let typing settle
      while (!signal.aborted) {
        if (!document.hidden) {
          const start = Date.now();
          setState((s) => ({ ...s, loading: true }));
          await runRound({ ...ctxRef.current, signal }, onQuote);
          if (signal.aborted) return;
          setState((s) => ({ ...s, loading: false }));
          await sleep(Math.max(1500, start + interval() - Date.now()));
        } else await sleep(500);
      }
    })();
    return () => ctrl.abort();
  }, [key, paused, nonce]);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);
  return { quotes: state.key === key ? Object.values(state.quotes) : [], loading: state.loading, refresh };
}
