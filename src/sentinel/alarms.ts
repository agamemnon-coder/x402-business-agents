// Purser Sentinel's drift alarms (docs/security/sentinel.md, "Drift alarms"). Code compares, nothing else; an alarm
// changes no status and no score: it names what moved and the owner step that answers it.
//
//   status-down         a layer's status fell since the previous dated record (live > integrated > in progress > planned);
//   key-over-age        a key past its crypto-period, as the Crypto Steward's key rules measure it (KEY_RULES);
//   record-stale        a record older than its freshness window (a design record, or the newest live record);
//   kill-switch-drift   a CBOM entry every scheme of which the kill-switch disables, while the CBOM still lists code
//                       that uses it (an occurrence whose file exists);
//   guard-canary-missed a day's synthetic attack that Sentinel Guard did not detect, or no detected one for over a day
//                       (made by src/guard/canary.ts guardCanaryMissed from the guard's record of its canaries, in this
//                       shape, so the command centre shows it with the others).

import { CRYPTO_ALLOW_LIST, KNOWN_SCHEMES, type SchemeKind } from "../config/cryptoAgility.js";
import { STATUS_ORDER, type LayerResult, type RegistryStatus, type Tree } from "./registry.js";
import type { Finding } from "./types.js";

export type AlarmKind = "status-down" | "key-over-age" | "record-stale" | "kill-switch-drift" | "guard-canary-missed";
export interface Alarm {
  /** Stable: the same subject and kind give the same id on every run. */
  id: string;
  kind: AlarmKind;
  severity: "high" | "medium";
  /** The registry layer it concerns, or null (a key, a CBOM entry). */
  layer: string | null;
  subject: string;
  detail: string;
  owner_step: string;
}

/** The previous record's statuses: what status-down compares against. */
export interface PreviousRecord { as_of: string; layers: { id: string; status: RegistryStatus }[] }

export function statusDown(now: readonly LayerResult[], previous: PreviousRecord | null): Alarm[] {
  if (!previous) return [];
  const before = new Map(previous.layers.map((l) => [l.id, l.status]));
  return now.flatMap((l) => {
    const was = before.get(l.id);
    if (!was || STATUS_ORDER[l.status] >= STATUS_ORDER[was]) return [];
    return [{
      id: `status-down:${l.id}`, kind: "status-down" as const, severity: "high" as const, layer: l.id, subject: l.name,
      detail: `${was} on ${previous.as_of}, ${l.status} now${l.reasons.length ? `: ${l.reasons[0]}` : ""}`,
      owner_step: l.owner_step,
    }];
  });
}

/** Keys past their crypto-period: the steward's key-over-age findings at high (over, not merely near). */
export function keysOverAge(findings: readonly Pick<Finding, "id" | "kind" | "severity" | "subject" | "title" | "proposal">[]): Alarm[] {
  return findings.filter((f) => f.kind === "key-over-age" && (f.severity === "high" || f.severity === "critical")).map((f) => ({
    id: `key-over-age:${f.subject}`, kind: "key-over-age" as const, severity: "high" as const, layer: null, subject: f.subject, detail: f.title,
    owner_step: `${f.proposal.summary}: ${f.proposal.approvedBy}`,
  }));
}

export function staleRecords(layers: readonly LayerResult[]): Alarm[] {
  const out: Alarm[] = [];
  for (const l of layers) {
    const seen = new Set<string>();
    const records = [...l.records, ...l.operation.checks.flatMap((c) => (c.record ? [c.record] : []))];
    for (const r of records) {
      if (!r.stale || seen.has(r.path)) continue;
      seen.add(r.path);
      out.push({
        id: `record-stale:${l.id}:${r.path}`, kind: "record-stale", severity: "medium", layer: l.id, subject: r.path,
        detail: r.date ? `${r.age_days} day(s) old, its window is ${r.fresh_days}` : `no date can be read from it (window ${r.fresh_days} days)`,
        owner_step: l.owner_step,
      });
    }
  }
  return out;
}

/**
 * Which CBOM entries (bom-ref) each scheme of the kill-switch rests on. A CBOM entry is disabled by the switch only when
 * every scheme that rests on it is off. Held complete against KNOWN_SCHEMES and the CBOM by test/sentinel-registry.test.ts.
 */
export const SCHEME_ASSETS: Readonly<Record<SchemeKind, Readonly<Record<string, readonly string[]>>>> = {
  "passkey-alg": { "-50": ["crypto/algorithm/ml-dsa-87"], "-49": ["crypto/algorithm/ml-dsa-65"], "-48": ["crypto/algorithm/ml-dsa-44"], "-7": ["crypto/algorithm/ecdsa-p256"], "-257": ["crypto/algorithm/rsa"] },
  "record-suite": {
    "ed25519+ml-dsa-87": ["crypto/algorithm/ed25519", "crypto/algorithm/ml-dsa-87"],
    "ed25519+ml-dsa-65": ["crypto/algorithm/ed25519", "crypto/algorithm/ml-dsa-65"],
    ed25519: ["crypto/algorithm/ed25519"],
  },
  "anchor-seal-suite": {
    "purser.anchor-seal/ed25519+ml-dsa-87+slh-dsa-sha2-192s/v1": ["crypto/algorithm/ed25519", "crypto/algorithm/ml-dsa-87", "crypto/algorithm/slh-dsa-sha2-192s"],
    "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s/v1": ["crypto/algorithm/ed25519", "crypto/algorithm/ml-dsa-65", "crypto/algorithm/slh-dsa-sha2-192s"],
    "purser.anchor-seal/ed25519+slh-dsa-sha2-192s/v1": ["crypto/algorithm/ed25519", "crypto/algorithm/slh-dsa-sha2-192s"],
    "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+fn-dsa-512/v1": ["crypto/algorithm/ed25519", "crypto/algorithm/ml-dsa-65", "crypto/algorithm/slh-dsa-sha2-192s", "crypto/algorithm/fn-dsa-512"],
    "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+falcon-512-round3/v1": ["crypto/algorithm/ed25519", "crypto/algorithm/ml-dsa-65", "crypto/algorithm/slh-dsa-sha2-192s", "crypto/algorithm/falcon-512-round3"],
    "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+mayo-1-r3/v1": ["crypto/algorithm/ed25519", "crypto/algorithm/ml-dsa-65", "crypto/algorithm/slh-dsa-sha2-192s", "crypto/algorithm/mayo-1-r3"],
    "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+uov-Is-pkc-skc-r3/v1": ["crypto/algorithm/ed25519", "crypto/algorithm/ml-dsa-65", "crypto/algorithm/slh-dsa-sha2-192s", "crypto/algorithm/uov-is-pkc-skc-r3"],
    "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+sqisign-p324-3-r3/v1": ["crypto/algorithm/ed25519", "crypto/algorithm/ml-dsa-65", "crypto/algorithm/slh-dsa-sha2-192s", "crypto/algorithm/sqisign-p324-3-r3"],
    "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+faest-128s-r3/v1": ["crypto/algorithm/ed25519", "crypto/algorithm/ml-dsa-65", "crypto/algorithm/slh-dsa-sha2-192s", "crypto/algorithm/faest-128s-r3"],
  },
  "sealed-format": { v4: ["crypto/algorithm/aes-256-gcm"], v3: ["crypto/algorithm/kms-symmetric-wrap", "crypto/algorithm/aes-256-gcm"], v2: ["crypto/algorithm/aes-256-gcm"], v1: ["crypto/algorithm/aes-256-gcm"] },
  "challenge-version": { v1: ["crypto/algorithm/sha-256"], v0: ["crypto/algorithm/sha-256"] },
  "tls-group": { X25519MLKEM768: ["crypto/protocol/tls-1.3", "crypto/protocol/tls-1.3-runner-outbound"] },
  "pq-encryption-suite": {
    "purser.pqenc/x-wing-aes256gcm/v1": ["crypto/algorithm/x-wing", "crypto/algorithm/aes-256-gcm"],
    "purser.pqenc/local-aes256gcm/v1": ["crypto/algorithm/aes-256-gcm"],
    "purser.pqenc/ml-kem-1024-hkdf-sha384-aes256gcm/v1": ["crypto/algorithm/ml-kem-1024", "crypto/algorithm/aes-256-gcm"],
    "purser.pqenc/x-wing+hqc-256-aes256gcm/v1": ["crypto/algorithm/x-wing", "crypto/algorithm/hqc-256", "crypto/algorithm/aes-256-gcm"],
    "purser.pqenc/x-wing+frodokem-976-shake-aes256gcm/v1": ["crypto/algorithm/x-wing", "crypto/algorithm/frodokem-976-shake", "crypto/algorithm/aes-256-gcm"],
    "purser.pqenc/x-wing+hqc-256-v5.1-aes256gcm/v1": ["crypto/algorithm/x-wing", "crypto/algorithm/hqc-256-v5.1", "crypto/algorithm/aes-256-gcm"],
    "purser.pqenc/x-wing+classic-mceliece-6688128f-iso-aes256gcm/v1": ["crypto/algorithm/x-wing", "crypto/algorithm/classic-mceliece-6688128f", "crypto/algorithm/aes-256-gcm"],
  },
  // The kinds the rounds after Sentinel's added (4 Dec 2026), each with the CBOM entries it rests on.
  "psi-suite": { "purser.fraudintel/voprf-ristretto255-sha512+x-wing-hpke/v1": ["crypto/algorithm/voprf-ristretto255-sha512", "crypto/algorithm/x-wing", "crypto/algorithm/aes-256-gcm"] },
  "agent-suite": {
    "purser.agent-id/ed25519+ml-dsa-65/v1": ["crypto/algorithm/ed25519", "crypto/algorithm/ml-dsa-65"],
    "purser.agent-id/ed25519+ml-dsa-87/v1": ["crypto/algorithm/ed25519", "crypto/algorithm/ml-dsa-87"],
    "purser.agent-id/ed25519/v1": ["crypto/algorithm/ed25519"],
  },
  "threshold-signature": {
    "purser.thmldsa/ml-dsa-44/v0": ["crypto/algorithm/ml-dsa-44"],
    "purser.thmldsa/ml-dsa-65/v0": ["crypto/algorithm/ml-dsa-65"],
    "purser.thmldsa/ml-dsa-87/v0": ["crypto/algorithm/ml-dsa-87"],
  },
  "pq-channel-suite": { "purser.pqchannel/x-wing-ratchet/v1": ["crypto/algorithm/x-wing", "crypto/algorithm/aes-256-gcm"] },
  "fhe-scheme": { "purser.fhe/bfv-n16384-q410-t65537/v1": ["crypto/algorithm/bfv-n16384-q410"] },
  "mpc-tls-proof": { "purser.mpctls/tlsn-0.1.0-beta.1/tls12-p256-aes128gcm+notary-p256/v0": ["crypto/algorithm/ecdh-p256", "crypto/algorithm/aes-128-gcm", "crypto/algorithm/hmac-sha-256", "crypto/algorithm/ecdsa-p256", "crypto/algorithm/sha-256"] },
  "notary-link": { "purser.notary-link/x-wing+ed25519+ml-dsa-65/v1": ["crypto/algorithm/x-wing", "crypto/algorithm/ed25519", "crypto/algorithm/ml-dsa-65", "crypto/algorithm/aes-256-gcm"] },
  // The ICC exchange's message-level encryption (pq-closeout): the service's RSA-OAEP JWE, inside hybrid TLS or not.
  "icc-mle": {
    "purser.icc-mle/rsa-oaep-jwe+tls-x25519mlkem768/v1": ["crypto/algorithm/rsa-oaep", "crypto/protocol/tls-1.3-runner-outbound"],
    "purser.icc-mle/rsa-oaep-jwe/v1": ["crypto/algorithm/rsa-oaep"],
  },
  "pq-channel-auth": { "purser.pq-channel/ed25519+ml-dsa-65/v1": ["crypto/algorithm/ed25519", "crypto/algorithm/ml-dsa-65", "crypto/protocol/tls-1.3-pq-mtls-own-channels"] },
  "session-mac": { "pcs/hmac-sha256": ["crypto/algorithm/hmac-sha-256"], "pca/hmac-sha256": ["crypto/algorithm/hmac-sha-256"] },
  "terms-hash": { sha256: ["crypto/algorithm/sha-256"] },
  "artifact-signature": {
    "hss-lms-sha256": ["crypto/algorithm/hss-lms-sha256"], "fn-dsa-512": ["crypto/algorithm/fn-dsa-512"], "falcon-512-round3": ["crypto/algorithm/falcon-512-round3"],
    "mayo-1-r3": ["crypto/algorithm/mayo-1-r3"],
    "uov-Is-pkc-skc-r3": ["crypto/algorithm/uov-is-pkc-skc-r3"],
    "sqisign-p324-3-r3": ["crypto/algorithm/sqisign-p324-3-r3"],
    "faest-128s-r3": ["crypto/algorithm/faest-128s-r3"],
  },
};

export type AllowList = Readonly<Record<SchemeKind, readonly string[]>>;

/** The CBOM entries the switch disables (every scheme resting on them off), each with the schemes that are off. */
export function disabledAssets(allow: AllowList = CRYPTO_ALLOW_LIST): Map<string, string[]> {
  const on = new Set<string>(), off = new Map<string, string[]>();
  for (const kind of Object.keys(KNOWN_SCHEMES) as SchemeKind[]) {
    for (const id of KNOWN_SCHEMES[kind]) {
      const enabled = allow[kind].includes(id);
      for (const ref of SCHEME_ASSETS[kind][id] ?? []) {
        if (enabled) on.add(ref);
        else off.set(ref, [...(off.get(ref) ?? []), `${kind}:${id}`]);
      }
    }
  }
  for (const ref of on) off.delete(ref);
  return off;
}

interface CbomComponent { "bom-ref"?: string; name?: string; evidence?: { occurrences?: { location?: string }[] }; properties?: { name?: string; value?: string }[] }

/** A CBOM entry marked experimental, pre-standard or opt-in (a standard suite a company turns on) and tied to the switch (scripts/cbom.ts `experimental`,
 * `preStandard`): its code is there and kept off on purpose until a person enables it (the Crypto Steward reports it,
 * experimental-asset or pre-standard-asset), so it is no drift. */
const experimentalOff = (c: CbomComponent): boolean =>
  (c.properties ?? []).some((p) => p.name === "purser:status" && /^(?:experimental|pre-standard|opt-in)/.test(p.value ?? "")) &&
  (c.properties ?? []).some((p) => p.name === "purser:kill-switch");

export function killSwitchDrift(tree: Tree, cbomPath = "docs/security/cbom.cdx.json", allow: AllowList = CRYPTO_ALLOW_LIST): Alarm[] {
  const text = tree.read(cbomPath);
  if (text === null) return [];
  let components: CbomComponent[];
  try { components = ((JSON.parse(text) as { components?: CbomComponent[] }).components ?? []).filter((c) => c && typeof c === "object"); } catch { return []; }
  const off = disabledAssets(allow);
  const out: Alarm[] = [];
  for (const c of components) {
    const ref = c["bom-ref"];
    if (!ref || !off.has(ref) || experimentalOff(c)) continue;
    const used = (c.evidence?.occurrences ?? []).map((o) => o.location ?? "").filter((p) => p && tree.exists(p));
    if (!used.length) continue;
    out.push({
      id: `kill-switch-drift:${ref}`, kind: "kill-switch-drift", severity: "high", layer: "crypto-agility", subject: c.name ?? ref,
      detail: `disabled by the kill-switch (${off.get(ref)!.join(", ")}), yet the CBOM lists ${used.length} file(s) using it: ${used.slice(0, 5).join(", ")}${used.length > 5 ? ", …" : ""}`,
      owner_step: "Remove the code that still uses it, or re-enable the scheme, in a reviewed pull request; then regenerate the CBOM (npm run cbom).",
    });
  }
  return out;
}

const ALARM_ORDER: Readonly<Record<AlarmKind, number>> = { "status-down": 0, "guard-canary-missed": 1, "kill-switch-drift": 2, "key-over-age": 3, "record-stale": 4 };
export const sortAlarms = (as: readonly Alarm[]): Alarm[] =>
  [...as].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "high" ? -1 : 1) || ALARM_ORDER[a.kind] - ALARM_ORDER[b.kind] || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
