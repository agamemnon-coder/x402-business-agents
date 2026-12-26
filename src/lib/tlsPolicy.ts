// One trust policy for this process's outbound TLS (P02-023; docs/security/requirements.md, "Outbound TLS"): TLS 1.2 at
// least, the server's certificate and name always checked, against Node's bundled roots. The start gate
// (src/ops/startGate.ts) reads the environment once; but Node reads NODE_TLS_REJECT_UNAUTHORIZED again at every new
// connection and tls.DEFAULT_MIN_VERSION can be set by any module, so a library that changes either after the start
// would switch checks off for the calls to the bank. tlsSwitchedOff is therefore asked before every outbound call
// (src/lib/outboundPolicy.ts): switched off, nothing is sent.
//
// At expiry nothing is bypassed: a partner's certificate that ended, names another host or comes from an unknown CA
// fails the call before a header leaves (src/lib/tlsFailures.ts logs the host and the reason), and a payment waits.
// test/tls-policy.test.ts shows it with real connections.

// Where the code opens a TLS connection itself (node:tls, node:https), it states both, whatever the process's defaults
// are; test/no-tls-disable.test.ts walks the code for that.
const WEAK = new Set(["TLSv1", "TLSv1.1"]);

export interface TlsDefaults { DEFAULT_MIN_VERSION?: string; DEFAULT_MAX_VERSION?: string }

function nodeDefaults(): { env: Record<string, string | undefined>; tls: TlsDefaults | null } {
  const p = (globalThis as { process?: { env?: Record<string, string | undefined>; getBuiltinModule?: (id: string) => unknown } }).process;
  return { env: p?.env ?? {}, tls: typeof p?.getBuiltinModule === "function" ? (p.getBuiltinModule("node:tls") as TlsDefaults) : null };
}

/** Why this process's TLS defaults may not be used now, or null: certificate checks off, or TLS below 1.2 allowed. */
export function tlsSwitchedOff(d: { env: Record<string, string | undefined>; tls: TlsDefaults | null } = nodeDefaults()): string | null {
  const reject = d.env.NODE_TLS_REJECT_UNAUTHORIZED;
  if (reject !== undefined && reject !== "1") return "certificate checks are switched off in this process (NODE_TLS_REJECT_UNAUTHORIZED)";
  if (d.tls && (WEAK.has(String(d.tls.DEFAULT_MIN_VERSION)) || WEAK.has(String(d.tls.DEFAULT_MAX_VERSION)))) return `this process allows TLS below 1.2 (tls.DEFAULT_MIN_VERSION ${String(d.tls.DEFAULT_MIN_VERSION)})`;
  return null;
}

/**
 * Every certificate this repository pins: where it is, when it ends, and what stops then. Beside these are keys pinned
 * without a certificate (AMD's root by the hash of its key, the notaries' and the relay's keys): they do not end.
 * test/tls-policy.test.ts holds the list to the code: a pinned certificate that is not here fails it.
 */
export interface TrustAnchor { id: string; file: string; sha256: string; ends: string; what: string; then: string }
export const TRUST_ANCHORS: readonly TrustAnchor[] = [
  { id: "fido-mds", file: "src/passkey/mds.ts", sha256: "cbb522d7b7f127ad6a0113865bdf1cd4102e7d0759af635a7cf4720dc963c53b", ends: "2029-03-18", what: "GlobalSign Root CA - R3, over the FIDO Alliance's list of unsafe security keys", then: "the list is no longer renewed (no key stops for it); pin the root the list is signed under then" },
  { id: "sigstore-fulcio", file: "appliance/pins/sigstore.json", sha256: "15d795348226b4649f750f5802592c393bee7cc53c3b86982175b7ad087efe47", ends: "2031-10-05", what: "Sigstore's intermediate CA, over Purser OS releases", then: "a release signed under it no longer verifies" },
  { id: "sigstore-root", file: "appliance/pins/sigstore.json", sha256: "3ba7b6cc4e95469d4d334b49cb257ad8537076fa84b0ca87ff4ecfe6a54680c1", ends: "2031-10-05", what: "Sigstore's root CA, over Purser OS releases", then: "a release signed under it no longer verifies" },
  { id: "apple-app-attest", file: "src/passkey/appAttestRoot.ts", sha256: "1cb9823ba28ba6ad2d33a006941de2ae4f513ef1d4e831b9f7e0fa7b6242c932", ends: "2045-03-15", what: "Apple's App Attestation root, over the iPhone app's keys", then: "no new key of the app is bound" },
  { id: "intel-sgx", file: "src/attest/intelRoot.ts", sha256: "44a0196b2b99f889b8e149e95b807a350e7424964399e885a7cbb8ccfab674d3", ends: "2049-12-31", what: "Intel's SGX root, over a confidential machine's quote", then: "a quote no longer verifies" },
];

/** The pinned certificates that end within `days`, or ended, in words for the owner. */
export function anchorsEnding(now: Date, days: number, anchors: readonly TrustAnchor[] = TRUST_ANCHORS): string[] {
  return anchors.filter((a) => Date.parse(`${a.ends}T00:00:00Z`) - now.getTime() < days * 86_400_000)
    .map((a) => `the pinned certificate "${a.what}" ${Date.parse(`${a.ends}T00:00:00Z`) <= now.getTime() ? "ended" : "ends"} on ${a.ends} (${a.file}): then ${a.then}`);
}
