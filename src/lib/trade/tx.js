// Just enough Solana transaction handling to inspect what a quote source sent us.

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function base58(bytes) {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = "";
  for (; n > 0n; n /= 58n) out = ALPHABET[Number(n % 58n)] + out;
  for (const b of bytes) {
    if (b) break;
    out = `1${out}`;
  }
  return out;
}

export const isAddress = (s) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s || "");

export function toBase64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 4096) s += String.fromCharCode(...bytes.subarray(i, i + 4096));
  return btoa(s);
}

export const fromBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const fromHex = (s) => Uint8Array.from(s.replace(/^0x/, "").match(/../g) || [], (h) => parseInt(h, 16));

/**
 * Read a wire transaction: signatures, account keys and top-level
 * instructions. Legacy and v0 only, which is all we ask quote sources for.
 */
export function parseTx(bytes) {
  let at = 0;
  const take = (n) => {
    if (at + n > bytes.length) throw new Error("Truncated transaction");
    at += n;
    return bytes.subarray(at - n, at);
  };
  const compact = () => {
    let v = 0;
    for (let shift = 0; shift < 21; shift += 7) {
      const b = take(1)[0];
      v |= (b & 127) << shift;
      if (!(b & 128)) return v;
    }
    throw new Error("Bad length in transaction");
  };
  const many = (fn) => Array.from({ length: compact() }, fn);

  const signatures = many(() => take(64));
  const message = bytes.subarray(at);
  let version = "legacy";
  if (bytes[at] & 128) {
    version = take(1)[0] & 127;
    if (version !== 0) throw new Error(`Unsupported transaction version ${version}`);
  }
  const [signers, readonlySigners, readonlyOthers] = take(3);
  const keys = many(() => base58(take(32)));
  const blockhash = base58(take(32));
  const instructions = many(() => ({
    programId: keys[take(1)[0]],
    accounts: [...take(compact())],
    data: take(compact()),
  }));
  return { signatures, message, version, signers, readonlySigners, readonlyOthers, keys, blockhash, instructions };
}

export const isSigned = (sig) => sig.some((b) => b !== 0);

export const sameBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
export const MAX_COMPUTE_UNITS = 1_400_000;

/**
 * Assemble the raw instructions from Jupiter's router into a transaction.
 * `units` is the compute limit, `maxPriorityLamports` caps the priority fee.
 */
export async function compileBuild(build, taker, { units = MAX_COMPUTE_UNITS, maxPriorityLamports = 5_000_000 } = {}) {
  const kit = await import("@solana/kit");
  const u32 = new Uint8Array(5);
  u32[0] = 2; // SetComputeUnitLimit
  new DataView(u32.buffer).setUint32(1, units, true);

  const price = new Uint8Array(9);
  price[0] = 3; // SetComputeUnitPrice, in millionths of a lamport per unit
  const quoted = (build.computeBudgetInstructions || []).map((ix) => fromBase64(ix.data)).find((d) => d[0] === 3 && d.length === 9);
  const wanted = quoted ? new DataView(quoted.buffer, quoted.byteOffset).getBigUint64(1, true) : 0n;
  const cap = (BigInt(maxPriorityLamports) * 1_000_000n) / BigInt(units);
  new DataView(price.buffer).setBigUint64(1, wanted < cap ? wanted : cap, true);

  const role = (a) => (a.isSigner ? 2 : 0) + (a.isWritable ? 1 : 0);
  const convert = (ix) => ({
    programAddress: kit.address(ix.programId),
    accounts: ix.accounts.map((a) => ({ address: kit.address(a.pubkey), role: role(a) })),
    data: fromBase64(ix.data),
  });
  const instructions = [
    { programAddress: kit.address(COMPUTE_BUDGET), data: u32 },
    { programAddress: kit.address(COMPUTE_BUDGET), data: price },
    ...[
      ...(build.setupInstructions || []),
      build.swapInstruction,
      build.cleanupInstruction,
      ...(build.otherInstructions || []),
    ]
      .filter(Boolean)
      .map(convert),
  ];
  const tables = Object.fromEntries(
    Object.entries(build.addressesByLookupTableAddress || {}).map(([t, list]) => [t, list.map((a) => kit.address(a))])
  );
  const { blockhash, lastValidBlockHeight } = build.blockhashWithMetadata;
  const message = kit.pipe(
    kit.createTransactionMessage({ version: 0 }),
    (m) => kit.setTransactionMessageFeePayer(kit.address(taker), m),
    (m) =>
      kit.setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: Array.isArray(blockhash) ? base58(blockhash) : blockhash, lastValidBlockHeight: BigInt(lastValidBlockHeight) },
        m
      ),
    (m) => kit.appendTransactionMessageInstructions(instructions, m),
    (m) => kit.compressTransactionMessageUsingAddressLookupTables(m, tables)
  );
  const bytes = new Uint8Array(kit.getTransactionEncoder().encode(kit.compileTransaction(message)));
  if (bytes.length > 1232) throw new Error("Route too large for one transaction");
  return bytes;
}
