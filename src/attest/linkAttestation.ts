// The attestation verifier N1's link hub and Purser Cloud use (docs/security/purser-os-hardening.md, 7 and 10): it ties
// the TPM quote check (attestDevice) and N1's rule (mayCoSign) to the lost-laptop log (src/notary/revocation.ts).
//
// The hub (notary/src/dialoutHub.ts, option `attestation`) asks every notary on its link for a quote over a fresh nonce
// after the handshake and again every few minutes; `check` verifies it against that peer's pinned policy and keeps the
// latest result; `mayCoSign` is asked before every request that can make the notary co-sign. Fail closed everywhere: a
// peer without a policy, a device reported lost, no attestation yet, a failed one or an old one is refused.
//
// Purser Cloud's device posture (`devicePosture`) reads the same state: whether each notary device may co-sign now, and
// why not. `countsTowardQuorum` drops an unattested or revoked N2's key from the quorum's count, as
// countedWithRevocations drops a revoked key.
import { attestDevice, mayCoSign, policyId, type Attestation, type DevicePolicy } from "./deviceAttestation.js";
import { refusedDevice, type Revocation } from "../notary/revocation.js";

export type Verdict = { ok: true } | { ok: false; reason: string };

export interface LinkAttestationOptions {
  /** Peer name on the link (the hub's NOTARY_DIALOUT_PEERS name) -> the device policy pinned at enrolment. */
  policies: Readonly<Record<string, DevicePolicy>>;
  /** The company's lost-laptop log (the key log's revocations): read on every decision. */
  revocations: () => readonly Revocation[];
  now?: () => Date;
  everyMs?: number;
  log?: (e: Record<string, unknown>) => void;
}

export interface LinkAttestation {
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
  const policyOf = (peer: string): DevicePolicy | null => (Object.hasOwn(o.policies, peer) ? o.policies[peer]! : null);
  return {
    everyMs: o.everyMs ?? 300_000,
    latest: (peer) => latest.get(peer) ?? null,
    check(peer, evidence, nonce) {
      const policy = policyOf(peer);
      if (!policy) return { ok: false, reason: `no attestation policy is pinned for ${peer.slice(0, 32)}: refused` };
      if (refusedDevice(policy.device, o.revocations())) { latest.delete(peer); return { ok: false, reason: `${policy.device} was reported lost: refused for good` }; }
      if (nonce.length !== 32) return { ok: false, reason: "the nonce is 32 bytes" };
      const a = evidence === null || evidence === undefined
        ? { ok: false as const, code: "bad_evidence" as const, reason: "no attestation evidence (the machine has no quote to give)" }
        : attestDevice(evidence, policy, nonce, now());
      latest.set(peer, a);
      log({ event: "attest.checked", peer, device: policy.device, ok: a.ok, code: a.ok ? null : a.code, policy: policyId(policy) });
      return a.ok ? { ok: true } : { ok: false, reason: a.reason };
    },
    mayCoSign(peer) {
      const policy = policyOf(peer);
      if (!policy) return { ok: false, reason: `no attestation policy is pinned for ${peer.slice(0, 32)}: refused` };
      return mayCoSign(latest.get(peer) ?? null, policy, now(), { reportedLost: refusedDevice(policy.device, o.revocations()) });
    },
  };
}

/** One device's row on Purser Cloud's security page: may it co-sign now, and why not. */
export interface DevicePostureRow { device: string; peer: string; attested_at: string | null; may_cosign: boolean; reason: string | null; reported_lost: boolean }

export function devicePosture(a: LinkAttestation, policies: Readonly<Record<string, DevicePolicy>>, revocations: readonly Revocation[]): DevicePostureRow[] {
  return Object.entries(policies).sort(([x], [y]) => x.localeCompare(y)).map(([peer, p]) => {
    const l = a.latest(peer), v = a.mayCoSign(peer);
    return { device: p.device, peer, attested_at: l && l.ok ? l.at : null, may_cosign: v.ok, reason: v.ok ? null : v.reason, reported_lost: refusedDevice(p.device, revocations) };
  });
}

/**
 * Whether a notary key's co-signature may count toward a quorum: a key that belongs to an attested device counts only
 * while that device may co-sign; a revoked key never. Keys of notaries without a device policy (N1, N3 on servers)
 * are not this function's to refuse.
 */
export function countsTowardQuorum(keyId: string, deviceKeys: Readonly<Record<string, string>>, a: LinkAttestation, revocations: readonly Revocation[]): Verdict {
  if (revocations.some((r) => r.key_id === keyId)) return { ok: false, reason: `key ${keyId} was revoked in a lost-laptop report` };
  const peer = Object.hasOwn(deviceKeys, keyId) ? deviceKeys[keyId]! : null;
  return peer === null ? { ok: true } : a.mayCoSign(peer);
}
