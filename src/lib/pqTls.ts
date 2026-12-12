// Post-quantum hybrid key exchange on the runner's outbound TLS (4 December 2026): every HTTPS connection this Node
// process opens to a partner (Airwallex's sandbox, Alta's testnet RPC and facilitator, the Anthropic API) offers
// X25519MLKEM768 first (X25519 with ML-KEM-768, FIPS 203), with key shares for it AND for classical X25519, so a
// server without ML-KEM picks X25519 at once (no HelloRetryRequest). Traffic recorded today then cannot be opened later
// by breaking X25519 alone, wherever the partner supports it.
//
// How: Node's tls.DEFAULT_ECDH_CURVE is the group list of every TLS context made without its own ecdhCurve, servers and
// clients alike, so Node's fetch (undici), https and the clients built on them (the Anthropic SDK, viem's http
// transport, Airwallex's client, the Alta facilitator calls inside @metalntwx/metal-pay) all use it. It is process-wide
// on purpose: scoping it per client would need the undici npm package (a new dependency: Node's fetch takes an undici
// Dispatcher, and Node exposes none), and the facilitator calls run inside a library on the global fetch, out of reach.
// So the list set here is OpenSSL 3.5's own built-in default (ssl/t1_lib.c, TLS_DEFAULT_GROUP_LIST:
// "?*X25519MLKEM768 / ?*X25519:?secp256r1 / ?X448:?secp384r1:?secp521r1 / ?ffdhe2048:?ffdhe3072"; syntax in
// SSL_CTX_set1_groups_list(3), OpenSSL 3.5: "*" sends a key share, "?" ignores a group this build lacks, "/" separates
// tuples, which only servers use) with one change: X25519MLKEM768 is required, not "?", so a build without it fails
// here and says so instead of silently going classical. On OpenSSL 3.5 that is what "auto" already gives, for clients
// and servers in the process alike (servers ignore "*"; the tuples are the same); measured on Node 22.23.5 / OpenSSL
// 3.5.9 by reading the ClientHello: the same supported groups (X25519MLKEM768, X25519, P-256, X448, P-384, P-521,
// ffdhe2048, ffdhe3072) and key shares (X25519MLKEM768, X25519). What setting it adds: the choice is ours, not an
// OpenSSL build's or an openssl.cnf's, and the line at first use says which set is in use.
//
// Never anything else: certificate verification, roots, protocol versions and ciphers stay Node's defaults. If this
// Node's OpenSSL cannot take the list (before OpenSSL 3.5, no ML-KEM and no tuple syntax; Node 22.20+ and 24 carry
// 3.5), createSecureContext throws, and the process keeps "auto", its classical default, without failing. Purser
// Cloud's Workers are not Node (no tls module): there it does nothing (Cloudflare's own outbound, see
// docs/security/post-quantum.md). The measurement of what each partner accepts: scripts/pq-tls-check.ts --partners.

/** The hybrid group, alone. */
export const PQ_GROUP = "X25519MLKEM768";
/**
 * What the runner offers: OpenSSL 3.5's default list with X25519MLKEM768 required. Key shares (*) for X25519MLKEM768
 * and X25519; then P-256, X448, P-384, P-521 and the two FFDHE groups, each skipped (?) if this build lacks it.
 */
export const PQ_GROUPS = `*${PQ_GROUP}/?*X25519:?secp256r1/?X448:?secp384r1:?secp521r1/?ffdhe2048:?ffdhe3072`;

/** The part of node:tls this uses (injected in tests). */
export interface TlsGroups {
  DEFAULT_ECDH_CURVE: string;
  createSecureContext(options: { ecdhCurve: string }): unknown;
}

export type PqTlsState =
  /** X25519MLKEM768 offered first with X25519's key share beside it, the rest of OpenSSL 3.5's defaults after. */
  | { mode: "pq-hybrid"; groups: string }
  /** This Node cannot offer it: the process keeps its classical default. */
  | { mode: "classical"; groups: string; why: string }
  /** Someone set tls.DEFAULT_ECDH_CURVE before us: theirs is kept. */
  | { mode: "operator"; groups: string }
  /** Not Node (a Cloudflare Worker, a browser): nothing to set. */
  | { mode: "not-node"; groups: null };

/**
 * Set the process's TLS group list to PQ_GROUPS when this OpenSSL accepts it. Pure but for `tls`: nothing else is read
 * or written. An unknown group (an OpenSSL without ML-KEM) makes createSecureContext throw; then nothing is changed.
 */
export function applyPqTls(tls: TlsGroups | null): PqTlsState {
  if (!tls) return { mode: "not-node", groups: null };
  const before = tls.DEFAULT_ECDH_CURVE;
  if (before === PQ_GROUPS) return { mode: "pq-hybrid", groups: PQ_GROUPS };
  if (before !== "auto") return { mode: "operator", groups: before };
  try {
    tls.createSecureContext({ ecdhCurve: PQ_GROUPS });
  } catch (e) {
    return { mode: "classical", groups: before, why: (e as Error).message };
  }
  tls.DEFAULT_ECDH_CURVE = PQ_GROUPS;
  return { mode: "pq-hybrid", groups: PQ_GROUPS };
}

/** The one line said at first use. */
export function describePqTls(s: PqTlsState, versions: { node?: string; openssl?: string } = {}): string {
  const on = `Node ${versions.node ?? "?"}, OpenSSL ${versions.openssl ?? "?"}`;
  switch (s.mode) {
    case "pq-hybrid": return `outbound TLS: post-quantum hybrid ${PQ_GROUP} offered first, key shares for it and X25519, classical fallback (${s.groups}; ${on})`;
    case "classical": return `outbound TLS: classical key exchange only, this Node cannot offer ${PQ_GROUP} (${s.why}; ${on}; OpenSSL 3.5 needed: Node 22.20+ or 24)`;
    case "operator": return `outbound TLS: tls.DEFAULT_ECDH_CURVE was already set to ${s.groups}, kept (${on})`;
    case "not-node": return "outbound TLS: not Node, nothing set";
  }
}

/** node:tls in Node; null in a Worker or a browser (no static import, so a bundle for them carries nothing of it). */
function nodeTls(): TlsGroups | null {
  const g = globalThis as { navigator?: { userAgent?: string }; process?: { versions?: { node?: string }; getBuiltinModule?: (id: string) => unknown } };
  if (g.navigator?.userAgent === "Cloudflare-Workers") return null;
  if (!g.process?.versions?.node || typeof g.process.getBuiltinModule !== "function") return null;
  const tls = g.process.getBuiltinModule("node:tls") as TlsGroups | undefined;
  return tls && typeof tls.createSecureContext === "function" && typeof tls.DEFAULT_ECDH_CURVE === "string" ? tls : null;
}

/** Whether this Node's OpenSSL can offer X25519MLKEM768 at all (true, false; null when not Node). Changes nothing. */
export function mlkemAvailable(tls: TlsGroups | null = nodeTls()): boolean | null {
  if (!tls) return null;
  try { tls.createSecureContext({ ecdhCurve: PQ_GROUP }); return true; } catch { return false; }
}

let state: PqTlsState | null = null;

/**
 * Called by every outbound partner client before its first request (the Airwallex client, the Anthropic clients, the
 * Alta RPC and facilitator calls). Idempotent: the list is set once per process and the line is said once.
 */
export function ensurePqTls(say: (line: string) => void = (line) => console.error(line)): PqTlsState {
  if (state) return state;
  state = applyPqTls(nodeTls());
  if (state.mode !== "not-node") {
    const v = (globalThis as { process?: { versions?: { node?: string; openssl?: string } } }).process?.versions ?? {};
    say(describePqTls(state, v));
  }
  return state;
}
