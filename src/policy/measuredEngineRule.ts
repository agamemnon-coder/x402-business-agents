// The measured engine's policy key (docs/security/confidential-engine.md), on its own with no imports, so the CFO
// policy's rules (src/policy/rules.ts) and what loosens them (src/policy/loosens.ts, pure; the relay Worker reads it)
// read it without the attestation code.
//
//   engine.measured   "on": a payment's execution is released only to an engine instance in a confidential VM that
//                     attested, for this payment's terms, an image in the signed engine manifest (src/policy/measuredEngine.ts)
//
// Off by default for every company. Turning it on tightens; turning it off (or to anything unreadable) loosens, so it is
// a change the CFO signs with the passkey.

export const MEASURED_ENGINE_KEY = "engine.measured";

/** Whether a change of the measured engine's key loosens the policy, or null for any other key. */
export function measuredEngineLoosens(key: string, from: string, to: string): boolean | null {
  if (key !== MEASURED_ENGINE_KEY) return null;
  return from === "on" && to !== "on";
}
