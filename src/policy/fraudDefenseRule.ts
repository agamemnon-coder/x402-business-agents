// The policy keys of the fraud defences against AI-driven CFO and supplier fraud (docs/security/fraud-defense.md), on
// their own with no imports, so the CFO policy's rules (src/policy/rules.ts) and what loosens them (src/policy/loosens.ts,
// pure; the relay Worker reads it) read them without the controls' ledger code.
//
//   payee.callback_verify      "on": a new or changed payee account is paid nothing until a person has called the
//                              supplier back on a contact from the master data as it stood before the change, and
//                              recorded the outcome with their passkey (src/policy/callbackVerify.ts)
//   payee.vop                  "on": Verification of Payee before a first payment to an account or after a change;
//                              a close match or no match goes to the CFO (src/policy/vop.ts)
//   payee.vop_not_possible     "hold": a "verification check not possible" answer also goes to the CFO; "allow": not
//   fraud.anomaly_model        "on": a payment the company's own anomaly model scores above its threshold goes to the
//                              CFO, never paid alone (src/fraudmodel/)
//
// Every one of them only adds a hold. Turning one off (or "allow") loosens: proposed on the runner, approved with Face ID.

export const CALLBACK_KEY = "payee.callback_verify";
export const VOP_KEY = "payee.vop";
export const VOP_NOT_POSSIBLE_KEY = "payee.vop_not_possible";
export const ANOMALY_MODEL_KEY = "fraud.anomaly_model";

export const ON_OFF = ["off", "on"] as const;
export const VOP_NOT_POSSIBLE_CHOICES = ["hold", "allow"] as const;

/** The defaults: all off, and a "not possible" held once VoP is on. */
export const FRAUD_DEFENSE_DEFAULTS = { [CALLBACK_KEY]: "off", [VOP_KEY]: "off", [VOP_NOT_POSSIBLE_KEY]: "hold", [ANOMALY_MODEL_KEY]: "off" } as const;

/**
 * Whether a change of one of these keys loosens the policy, or null for any other key. On to anything but "on", or
 * "hold" to anything but "hold", loosens; anything unreadable counts as a loosening (fail closed).
 */
export function fraudDefenseLoosens(key: string, from: string, to: string): boolean | null {
  if (key === CALLBACK_KEY || key === VOP_KEY || key === ANOMALY_MODEL_KEY) return from === "on" && to !== "on";
  // An unset value is the default, "hold": leaving it for anything else loosens.
  if (key === VOP_NOT_POSSIBLE_KEY) return (from === "hold" || from === "") && to !== "hold";
  return null;
}
