// A drill's own approver: a labelled software passkey (src/redteam/authenticator.ts, no person's Face ID) for a ledger
// file the drill has just made. It enrols through the real ceremony and signs through the real check, so what the drill
// runs is approved as a payment is. Only for a new ledger: one that holds a passkey or an approval already is refused, so
// it never becomes a way to approve on a runner's ledger.

import type { DB } from "../db/open.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../passkey/ledger.js";
import { processAssertion, processRegistration } from "../passkey/process.js";
import { challengeFor } from "../passkey/webauthn.js";
import { FakeAuthenticator } from "../redteam/authenticator.js";

const RP = "purser.test", ORIGIN = `https://${RP}`;

/** Approves a proposal's stored terms on `db` (the drill's ledger, or a restored copy of it); throws unless approved. */
export type DrillApprove = (db: DB, proposalId: string, now?: Date) => Promise<void>;

export async function drillPasskey(db: DB, label: string, now = new Date()): Promise<DrillApprove> {
  const used = (db.prepare("SELECT (SELECT COUNT(*) FROM passkeys) + (SELECT COUNT(*) FROM approvals) AS n").get() as { n: number }).n;
  if (used) throw new Error("a drill's passkey is enrolled only in the drill's own new ledger: this one holds a passkey or an approval already");
  const auth = new FakeAuthenticator();
  let counter = 0;
  const { window, code } = openEnrolment(db, { rpId: RP, origin: ORIGIN }, now);
  const credential = auth.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP });
  const out = await processRegistration(db, { ticket: "drill-enrol", kind: "registration", proposal_id: null, body: JSON.stringify({ code, credential }), received_at: now.toISOString() }, { label }, now);
  if (out.status !== "pending") throw new Error(`the drill's passkey was not enrolled: ${out.message}`);
  confirmPasskey(db, fingerprintOf(auth.spkiSha256), now);
  return async (ledger, proposalId, at = new Date()) => {
    const hash = (ledger.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_sha256: string }).terms_sha256;
    const signed = auth.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: ++counter });
    const r = await processAssertion(ledger, { ticket: `drill-${proposalId}-${counter}`, kind: "assertion", proposal_id: proposalId, body: JSON.stringify({ proposal_id: proposalId, terms_sha256: hash, credential: signed }), received_at: at.toISOString() }, at);
    if (r.status !== "approved") throw new Error(`${proposalId} was not approved by the drill's passkey: ${r.message}`);
  };
}
