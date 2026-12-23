import { useEffect, useRef, useState } from "react";
import { dreamPlans } from "../../lib/dream";

/** Plans for `inputs` (null to skip), computed in a worker. Returns { result, busy }. */
export function useDreamPlans(inputs) {
  const [state, setState] = useState({ key: null, result: null });
  const worker = useRef(null);
  const key = inputs ? JSON.stringify(inputs) : null;

  useEffect(() => {
    if (typeof Worker === "undefined") return undefined;
    const w = new Worker(new URL("./dream.worker.js", import.meta.url), { type: "module" });
    w.onmessage = ({ data }) => setState({ key: data.id, result: data.result });
    worker.current = w;
    return () => {
      w.terminate();
      worker.current = null;
    };
  }, []);

  useEffect(() => {
    if (!key) return undefined;
    // A short pause while typing avoids queueing work for half-typed numbers.
    const t = setTimeout(() => {
      if (worker.current) worker.current.postMessage({ id: key, inputs });
      else setState({ key, result: dreamPlans(inputs) });
    }, 120);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return { result: key ? state.result : null, busy: !!key && state.key !== key };
}
