// Purser Cloud's integrity keys (posture review, 4 Dec): what is off in the hosted engine while a Worker secret is
// unset, so it is never silent. Without PURSER_CLOUD_CHECKPOINT_KEY a company's audit log is hash-chained but not
// checkpointed (./engine/checkpoints.ts), and since 5 Dec 2026 (controls L1) its engine FAILS CLOSED: no payment, no
// loosening policy change, no key enrolment; without PURSER_ENROLMENT_SEAL_KEY the engine's passkey rows carry no
// enrolment seal (src/passkey/seal.ts), an allowed state. Nothing refuses here. What it gives is a status:
// GET /v1/health says integrity.ok (a boolean, nothing more, for an uptime monitor), GET /v1/status names the unset
// keys and what is off for each (the company's owners), and the Worker logs integrity_keys_unset once per isolate.
// Only whether a secret is set is read here: never its value, which is not kept.

/** The Worker secrets this reads (cloud/src/worker.ts Bindings). */
export interface IntegritySecrets { PURSER_CLOUD_CHECKPOINT_KEY?: string; PURSER_ENROLMENT_SEAL_KEY?: string }

export interface IntegrityKeys {
  ok: boolean;
  /** Whether the engine runs here (ENGINE_MODE test_money): without it no company's ledger is in the cloud, and nothing is off. */
  engine: boolean;
  unset: { name: keyof IntegritySecrets; off: string }[];
}

const OFF: Record<keyof IntegritySecrets, string> = {
  PURSER_CLOUD_CHECKPOINT_KEY: "each company's audit log cannot be signed, so every company's engine refuses payments, loosening policy changes and key enrolments (fail closed; GET /v1/engine audit_checkpoints says broken): set it (openssl rand -base64 32)",
  // Not "set it now": a deployment that already has passkeys would refuse every one of them (unsealed) until each is
  // sealed again, and the cloud has no re-seal step yet (the runner's is npm run passkey -- seal).
  PURSER_ENROLMENT_SEAL_KEY: "the engine's passkey rows carry no enrolment seal, so a row written straight into its storage is not refused; setting it on a deployment that already has passkeys leaves each unsealed, so refused, until it is sealed again, and the cloud has no re-seal step yet",
};

const isSet = (v: string | undefined) => typeof v === "string" && v.trim().length > 0;

/** The status of the integrity keys for this deployment. */
export function integrityKeys(b: IntegritySecrets, engine: boolean): IntegrityKeys {
  const unset = engine ? (Object.keys(OFF) as (keyof IntegritySecrets)[]).filter((n) => !isSet(b[n])).map((name) => ({ name, off: OFF[name] })) : [];
  return { ok: unset.length === 0, engine, unset };
}
