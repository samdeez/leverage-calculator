/** fetch JSON with a timeout. Throws on non-2xx. */
export async function getJson(url, { timeout = 12000, headers, method = "GET", body } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, {
      method,
      headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status} ${url.split("?")[0]}`);
      err.status = res.status;
      throw err;
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Sliding-window limiter: at most `max()` starts in any `windowMs`. Bursts go
 * out immediately and only the overflow waits, which matches how gateways
 * count requests and is far quicker than spacing every call evenly.
 */
export function windowLimiter(max, windowMs) {
  const starts = [];
  let chain = Promise.resolve();
  return (fn) => {
    const slot = chain.then(async () => {
      for (;;) {
        const now = Date.now();
        while (starts.length && now - starts[0] >= windowMs) starts.shift();
        if (starts.length < max()) break;
        await sleep(starts[0] + windowMs - now + 5);
      }
      starts.push(Date.now());
    });
    chain = slot;
    return slot.then(fn);
  };
}

/** Run `fn` over `items` with at most `size` in flight. Never rejects. */
export async function pool(items, size, fn) {
  const queue = [...items];
  const worker = async () => {
    while (queue.length) {
      const item = queue.shift();
      try {
        await fn(item);
      } catch {
        /* each task reports its own failure */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, worker));
}

/** Reject if `promise` takes longer than `ms`, so no step can hang a sync. */
export function withDeadline(promise, ms, label = "Request") {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} took longer than ${Math.round(ms / 1000)}s`)), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Retry a request on HTTP 429 / network errors with exponential backoff. */
export async function withRetry(fn, { tries = 3, base = 2500 } = {}) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (err) {
      const retryable = err.status === 429 || err.status >= 500 || err.name === "AbortError" || err instanceof TypeError;
      if (!retryable || i >= tries - 1) throw err;
      await sleep(base * 2 ** i);
    }
  }
}

export const chunk = (arr, n) => {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
};
