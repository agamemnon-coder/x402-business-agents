// The bank-key quorum's policy key (docs/security/bank-key-quorum.md), on its own with no imports, so the CFO policy's
// rules (src/policy/rules.ts) and what loosens them (src/policy/loosens.ts, pure; the relay Worker reads it) read it
// without the release code.
//
//   bank_key.quorum   "on":   every Airwallex payout runs on a bank credential the notary quorum released for exactly
//                             its terms (src/bankkey/release.ts); no release, no payout; never a stored key
//                     "auto": the default. On once the company has a notary policy AND a sealed bank-key vault on
//                             record, or a vault pin outside the ledger (PURSER_BANK_KEY_PIN); off before that
//                     "off":  payouts run on the key the host holds, as before this setting existed
//
// Tightness runs off < auto < on. Any change to a looser value, or to anything unreadable, loosens: the CFO signs it with
// the passkey (src/policy/loosens.ts). A vault pin outside the ledger keeps it on whatever the ledger says.

export const BANK_KEY_QUORUM_KEY = "bank_key.quorum";
export const BANK_KEY_QUORUM_CHOICES = ["off", "auto", "on"] as const;
export const BANK_KEY_QUORUM_DEFAULT = "auto";

const rank = (v: string): number => BANK_KEY_QUORUM_CHOICES.indexOf(v as (typeof BANK_KEY_QUORUM_CHOICES)[number]);

/** Whether a change of the bank-key quorum's key loosens the policy, or null for any other key. */
export function bankKeyQuorumLoosens(key: string, from: string, to: string): boolean | null {
  if (key !== BANK_KEY_QUORUM_KEY) return null;
  // An empty "from" is the default (auto). Unreadable "to" loosens (fail closed).
  const f = rank(from === "" ? BANK_KEY_QUORUM_DEFAULT : from);
  const t = rank(to);
  if (t < 0) return true;
  if (f < 0) return t < rank("on");
  return t < f;
}
