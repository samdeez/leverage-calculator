import { useEffect, useState } from "react";
import { liveFeed } from "../lib/live";

/** Subscribe to a live price. Returns the latest tick or undefined. */
export function useLivePrice(symbol, enabled = true) {
  const [tick, setTick] = useState(() => (symbol ? liveFeed.get(String(symbol).toUpperCase()) : undefined));
  useEffect(() => {
    if (!symbol || !enabled) return undefined;
    setTick(liveFeed.get(String(symbol).toUpperCase()));
    return liveFeed.subscribe(symbol, setTick);
  }, [symbol, enabled]);
  return tick;
}

/**
 * Subscribe to many symbols at once: { [symbol]: tick }. With `everyMs`, ticks
 * are collected and applied together at that pace, so a large view doesn't
 * re-render on every trade.
 */
export function useLivePrices(symbols, everyMs = 0) {
  const key = [...new Set(symbols.filter(Boolean))].sort().join(",");
  const [ticks, setTicks] = useState({});
  useEffect(() => {
    if (!key) return undefined;
    let pending = {};
    let timer = null;
    let first = true;
    const flush = () => {
      timer = null;
      const batch = pending;
      pending = {};
      setTicks((cur) => ({ ...cur, ...batch }));
    };
    const onTick = (s) => (t) => {
      pending[s] = t;
      if (!everyMs) return flush();
      if (!timer) timer = setTimeout(flush, first ? 300 : everyMs);
      first = false;
    };
    const unsubs = key.split(",").map((s) => liveFeed.subscribe(s, onTick(s)));
    return () => {
      clearTimeout(timer);
      unsubs.forEach((u) => u());
    };
  }, [key, everyMs]);
  return ticks;
}

export function useFeedStatus() {
  const [status, setStatus] = useState(liveFeed.status);
  useEffect(() => liveFeed.onStatus(setStatus), []);
  return status;
}
