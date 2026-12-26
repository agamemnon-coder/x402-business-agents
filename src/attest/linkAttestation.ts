// The attestation verifier N1's link hub and Purser Cloud use (docs/security/purser-os-hardening.md, 7 and 10): it ties
// the TPM quote check (attestDevice) and N1's rule (mayCoSign) to the lost-laptop log (src/notary/revocation.ts).
//
// The hub (notary/src/dialoutHub.ts, option `attestation`) asks every notary on its link for a quote over a fresh nonce
// after the handshake and again every few minutes; `check` verifies it against that peer's pinned policy and keeps the
// latest result; `mayCoSign` is asked before every request that can make the notary co-sign. Fail closed everywhere: a
// peer without a policy, a device reported lost, no attestation yet, a failed one or an old one is refused.
//
// N1 loads this module at start (notary/src/linkAttestConfig.ts, NOTARY_ATTEST_VERIFIER) for every link peer that has
// a device policy; only the company's own revocations are read. The payment guard applies the same two rules to the
// co-signatures it counts (src/notary/guard.ts countedQuorum: revoked keys, and laptop keys without a recent passing
// attestation).
import { attestDevice, DevicePolicy, mayCoSign, policyId, type Attestation } from "./deviceAttestation.js";
import { refusedDevice, type Revocation } from "../notary/lostReport.js";

export type Verdict = { ok: true } | { ok: false; reason: string };

export interface LinkAttestationOptions {
  /** Peer name on the link (the hub's NOTARY_DIALOUT_PEERS name) -> the device policy pinned at enrolment. */
  policies: Readonly<Record<string, DevicePolicy>>;
  /** The company these notaries serve: only its revocations are read (another company's log never refuses a device). */
  company: string;
  /** The lost-laptop log (the key log's revocations): read on every decision, filtered to `company`. */
  revocations: () => readonly Revocation[];
  /** The measurements an owner withdrew (notary/src/trustList.ts), read on every decision: a laptop that measured one is refused. */
  withdrawn?: () => readonly string[];
  /** Why nothing can be decided now (no recent trust list), or null. */
  refusal?: () => string | null;
  now?: () => Date;
  everyMs?: number;
  log?: (e: Record<string, unknown>) => void;
}

export interface LinkAttestation {
  /** A peer with a device policy must attest; one without is a server notary, not asked. */
  required(peer: string): boolean;
  check(peer: string, evidence: unknown, nonce: Uint8Array): Verdict;
  mayCoSign(peer: string): Verdict;
  everyMs: number;
  /** The latest attestation of a peer (null: none yet). */
  latest(peer: string): Attestation | null;
}

export function linkAttestation(o: LinkAttestationOptions): LinkAttestation {
  const now = o.now ?? (() => new Date());
  const latest = new Map<string, Attestation>();
  const log = o.log ?? (() => undefined);
  // Every policy parsed at start (N1 hands them over as JSON): a malformed one stops the notary from starting.
  const policies: Record<string, DevicePolicy> = Object.fromEntries(Object.entries(o.policies).map(([k, v]) => [k, DevicePolicy.parse(v)]));
  const policyOf = (peer: string): DevicePolicy | null => (Object.hasOwn(policies, peer) ? policies[peer]! : null);
  const ours = () => o.revocations().filter((r) => r.company === o.company);
  return {
    everyMs: o.everyMs ?? 300_000,
    latest: (peer) => latest.get(peer) ?? null,
    required: (peer) => policyOf(peer) !== null,
    check(peer, evidence, nonce) {
      const policy = policyOf(peer);
      if (!policy) return { ok: false, reason: `no attestation policy is pinned for ${peer.slice(0, 32)}: refused` };
      if (refusedDevice(policy.device, ours())) { latest.delete(peer); return { ok: false, reason: `${policy.device} was reported lost: refused for good` }; }
      if (nonce.length !== 32) return { ok: false, reason: "the nonce is 32 bytes" };
      const a = evidence === null || evidence === undefined
        ? { ok: false as const, code: "bad_evidence" as const, reason: "no attestation evidence (the machine has no quote to give)" }
        : attestDevice(evidence, policy, nonce, now(), { withdrawn: new Set(o.withdrawn?.() ?? []) });
      latest.set(peer, a);
      log({ event: "attest.checked", peer, device: policy.device, ok: a.ok, code: a.ok ? null : a.code, policy: policyId(policy) });
      return a.ok ? { ok: true } : { ok: false, reason: a.reason };
    },
    mayCoSign(peer) {
      const policy = policyOf(peer);
      if (!policy) return { ok: false, reason: `no attestation policy is pinned for ${peer.slice(0, 32)}: refused` };
      const waits = o.refusal?.() ?? null;
      if (waits) return { ok: false, reason: waits };
      // Withdrawn since its last quote: it stops now, not at the next quote.
      const last = latest.get(peer), gone = last?.ok ? last.measured.find((m) => (o.withdrawn?.() ?? []).includes(m)) : undefined;
      if (gone) return { ok: false, reason: `${policy.device} runs something an owner withdrew (${gone.slice(0, 16)}): update it` };
      return mayCoSign(last ?? null, policy, now(), { reportedLost: refusedDevice(policy.device, ours()) });
    },
  };
}
