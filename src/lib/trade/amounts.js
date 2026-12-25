// Token amounts are BigInts in the smallest unit; they only become decimals for display.

/** "1.5" with 9 decimals → 1500000000n. Extra decimals are cut, never rounded up. */
export function toRaw(value, decimals) {
  const m = /^(\d*)(?:\.(\d*))?$/.exec(String(value ?? "").trim());
  if (!m || (!m[1] && !m[2])) return 0n;
  return BigInt((m[1] || "0") + (m[2] || "").slice(0, decimals).padEnd(decimals, "0"));
}

/** 1500000000n with 9 decimals → "1.5" */
export function fromRaw(raw, decimals) {
  const neg = raw < 0n;
  const s = (neg ? -raw : raw).toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals);
  const frac = decimals ? s.slice(-decimals).replace(/0+$/, "") : "";
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

export const toNum = (raw, decimals) => Number(fromRaw(raw, decimals));

/** `part` percent of a balance, exactly. */
export const percentOf = (raw, part) => (raw * BigInt(part)) / 100n;
