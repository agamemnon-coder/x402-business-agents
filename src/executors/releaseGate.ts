// The release rules on the real payment path (docs/security/agent-separation.md): before a payout is created, its
// account and amount must come out of a release rule (src/agentSeparation/release.ts releaseSigned) and through
// payoutInputs, which takes no tainted value and no handle, and what it gives must be exactly what the payout sends.
// The executors' own payee checks (holdReason, payeeReason) run as well: both must pass.
import { payoutInputs, releaseSigned } from "../agentSeparation/release.js";
import type { DB } from "../db/open.js";
import { toCents } from "../lib/money.js";

export function releasedPayout(db: DB, t: { beneficiary_id: string; amount: string; currency: string; iban_last4?: string }, termsSha256: string): { beneficiary_id: string; cents: number; currency: string } {
  const onFile = db.prepare("SELECT beneficiary_id, name, iban_last4, status FROM beneficiaries WHERE beneficiary_id = ?").get(t.beneficiary_id) as { beneficiary_id: string; name: string; iban_last4: string; status: string } | undefined;
  const r = releaseSigned(t, onFile ?? null, { terms_sha256: termsSha256 });
  if (!r.account.ok) throw new Error(`not released: ${r.account.why}; nothing is paid`);
  if (!r.amount.ok) throw new Error(`not released: ${r.amount.why}; nothing is paid`);
  const out = payoutInputs(r.account.value, r.amount.value);
  if (out.beneficiary_id !== t.beneficiary_id || out.cents !== toCents(t.amount) || out.currency !== t.currency) throw new Error("not released: the released payout is not the signed one; nothing is paid");
  return out;
}
