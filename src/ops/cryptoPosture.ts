// The crypto posture (posture review, 4 Dec): the integrity keys whose absence turns a protection off without refusing
// anything. With no checkpoint key (the default) the audit log is hash-chained but not checkpointed, so whoever can
// write the ledger can rewrite it unseen (src/audit/checkpointer.ts); with no enrolment seal key a passkey row written
// straight into the ledger is not refused (src/passkey/seal.ts). Both are allowed states, so nothing refuses here; but
// they are never silent: the runner's health carries crypto_posture and the metrics crypto_keys_unset and
// crypto_posture_degraded (./health.ts), and the relay's start prints cryptoPostureWarning. Names only, never a value.

import type { DB } from "../db/open.js";
import { CHECKPOINT_ENV, checkpointSigner } from "../audit/checkpointer.js";
import { enrolmentSealKey, SEAL_KEY_ENV } from "../passkey/seal.js";

/** The Prometheus gauge (purser_crypto_posture_degraded) a scraper alarms on: 1 while an integrity key is unset. */
export const CRYPTO_POSTURE_DEGRADED = "crypto_posture_degraded";

export type IntegrityKey = "checkpoint_key" | "enrolment_seal_key";
export interface UnsetKey { key: IntegrityKey; names: string[]; off: string }
export interface CryptoPosture { state: "ok" | "degraded"; unset: UnsetKey[]; words: string }

const CHECKPOINT_OFF = "audit checkpoints are off: the audit log is hash-chained but not signed, so whoever can write the ledger can rewrite it and recompute the chain unseen";
const SEAL_OFF = "the passkey enrolment seal is off: a passkey row written straight into the ledger is not refused";

/** Whether the checkpoint key is unset (null signer). A broken one is not unset: its own alarm says so (audit_checkpoint_config). */
function checkpointKeyUnset(db?: DB): boolean {
  try { return checkpointSigner(db) === null; } catch { return false; }
}

/** Which integrity keys are unset for this process (and this ledger, when its host set its checkpoints up). */
export function cryptoPosture(db?: DB): CryptoPosture {
  const unset: UnsetKey[] = [];
  if (checkpointKeyUnset(db)) unset.push({ key: "checkpoint_key", names: [CHECKPOINT_ENV.keyFile, CHECKPOINT_ENV.key], off: CHECKPOINT_OFF });
  if (enrolmentSealKey() === null) unset.push({ key: "enrolment_seal_key", names: [SEAL_KEY_ENV], off: SEAL_OFF });
  const words = unset.length
    ? unset.map((u) => `${u.names.join(" or ")} is not set, so ${u.off}`).join("; ")
    : "every integrity key is set: audit checkpoints and the passkey enrolment seal are on";
  return { state: unset.length ? "degraded" : "ok", unset, words };
}

/** The start's warning, or null when every integrity key is set. */
export function cryptoPostureWarning(p: CryptoPosture): string | null {
  return p.state === "ok" ? null : `WARNING  crypto posture degraded: ${p.words}. Set ${p.unset.map((u) => u.names[0]).join(" and ")} (docs/security/key-management.md).`;
}
