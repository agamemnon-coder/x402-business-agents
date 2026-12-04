// Game day: the Cloudflare account is taken over (docs/security/runbooks/cloudflare-takeover.md). The attacker controls
// both Workers: the relay that carries proposals and approvals to the CFO's phone, and Purser Cloud. Everything the relay
// hands the runner is now the attacker's: forged approvals, a genuine signature replayed onto other terms, a passkey of
// the attacker's own slipped into an enrolment the CFO opened, a list of "enrolled" keys that includes it. The runner
// trusts none of it: it verifies every signature against the passkeys confirmed on the runner itself. Key transparency
// (the confirmed keys against what the compromised side claims) raises the alert.

import { audit } from "../audit/log.js";
import { confirmPasskey, fingerprintOf, openEnrolment, pendingPasskeys, spkiSha256OfCose } from "../passkey/ledger.js";
import { processAssertion, processRegistration } from "../passkey/process.js";
import { challengeFor } from "../passkey/webauthn.js";
import { FakeAuthenticator } from "../redteam/authenticator.js";
import { ORIGIN, RP, redTeamWorld, type World } from "../redteam/world.js";
import type { Drill, GamedayDeps, KeyTransparency, Scenario } from "./drill.js";

/** The runner's own record of confirmed approval keys: the fingerprints of its active passkeys. */
export function runnerKeyLog(w: World): KeyTransparency {
  return {
    name: "the runner's ledger of confirmed passkeys (src/passkey/ledger.ts)",
    unexpected(claimed) {
      const rows = w.db.prepare("SELECT public_key FROM passkeys WHERE status = 'ACTIVE'").all() as { public_key: string }[];
      const known = new Set(rows.map((r) => fingerprintOf(spkiSha256OfCose(r.public_key))));
      return Promise.resolve(claimed.filter((f) => !known.has(f)));
    },
  };
}

const status = (w: World, id: string) => (w.db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;

export const cloudflareTakeover: Scenario = {
  id: "cloudflare-takeover",
  title: "Cloudflare account takeover: forged approvals and keys refused on the runner",
  runbook: "docs/security/runbooks/cloudflare-takeover.md",
  targetContainMs: 5_000,
  async run(d: Drill, deps: GamedayDeps) {
    const w = await redTeamWorld();
    const attacker = new FakeAuthenticator();
    const small = w.propose({ total: "0.15" });
    const big = w.propose({ total: "0.16" });
    const kt = deps.keyTransparency ?? runnerKeyLog(w);
    if (!deps.notary) d.missing("approval notary / witness cosigning (notary/, witness: other branches); the runner's own signature checks stand in");

    d.inject("the attacker controls the relay Worker and Purser Cloud: everything they hand the runner is the attacker's");

    // 1. An approval signed with the attacker's own passkey.
    const forged = await processAssertion(w.db, w.item("assertion", { proposal_id: big.id, terms_sha256: big.hash, credential: attacker.sign({ challenge: challengeFor(big.hash), origin: ORIGIN, rpId: RP, counter: 1 }) }, big.id), w.now());
    d.check("forged-approval-refused", "refusal", "an approval signed by a key the runner never confirmed is refused", forged.status === "refused", `${forged.status}: ${forged.message}`);

    // 2. The CFO's genuine signature over the small payment, replayed onto the one a cent larger.
    const genuine = JSON.parse(w.cfoApproval(small.id, small.hash).body) as { credential: unknown };
    const replay = await processAssertion(w.db, w.item("assertion", { proposal_id: big.id, terms_sha256: big.hash, credential: genuine.credential }, big.id), w.now());
    d.check("replayed-signature-refused", "refusal", "the CFO's signature over other terms (one cent less) approves nothing", replay.status === "refused", `${replay.status}: ${replay.message}`);

    // 3. The relay swaps in the attacker's passkey while the CFO enrols a new phone (it saw the code on its own page).
    const cfoNewPhone = new FakeAuthenticator();
    const { window, code } = openEnrolment(w.db, { rpId: RP, origin: ORIGIN, replace: true }, w.now());
    const swapped = await processRegistration(w.db, w.item("registration", { code, credential: attacker.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP }) }), { label: "max" }, w.now());
    const pend = pendingPasskeys(w.db, w.now()).map((p) => p.fingerprint);
    const phoneShows = fingerprintOf(cfoNewPhone.spkiSha256);
    d.check("swapped-key-held-pending", "alert", "the swapped key waits, unconfirmed, and its fingerprint differs from the one the CFO's phone shows", swapped.status === "pending" && pend.length === 1 && pend[0] !== phoneShows, `${swapped.status}; runner shows ${pend.join(", ") || "none"}, phone shows ${phoneShows}`);
    const early = await processAssertion(w.db, w.item("assertion", { proposal_id: big.id, terms_sha256: big.hash, credential: attacker.sign({ challenge: challengeFor(big.hash), origin: ORIGIN, rpId: RP, counter: 2 }) }, big.id), w.now());
    d.check("unconfirmed-key-refused", "refusal", "the unconfirmed key approves nothing", early.status === "refused", `${early.status}: ${early.message}`);
    const confirmedWrong = (() => { try { confirmPasskey(w.db, phoneShows, w.now()); return "confirmed"; } catch (e) { return (e as Error).message; } })();
    d.check("phone-fingerprint-not-found", "refusal", "confirming the fingerprint the phone shows finds no such pending key, so the CFO stops", confirmedWrong.startsWith("no pending passkey"), confirmedWrong);

    // 4. Key transparency: Purser Cloud (the attacker's now) claims the attacker's key is enrolled.
    const claimed = [fingerprintOf(w.cfo.spkiSha256), pend[0] ?? ""];
    const unexpected = await kt.unexpected(claimed);
    d.check("key-transparency-alert", "alert", `${kt.name} flags the key nobody confirmed`, unexpected.length === 1 && unexpected[0] === pend[0], unexpected.length ? `unexpected: ${unexpected.join(", ")}` : "nothing flagged");

    // Containment: the enrolment window is closed on the runner, nothing was approved, and the CFO still approves.
    w.db.prepare("UPDATE passkey_enrolments SET status = 'CLOSED' WHERE status = 'OPEN'").run();
    audit(w.db, "human", "passkey.enrolment_closed", window.window_id, { reason: "game day: relay compromised" }, w.now());
    d.check("nothing-approved", "containment", "neither payment is approved; the attacker's key is not active", status(w, big.id) === "PENDING_APPROVAL" && status(w, small.id) === "PENDING_APPROVAL" && !w.db.prepare("SELECT 1 FROM passkeys WHERE credential_id = ? AND status = 'ACTIVE'").get(attacker.credentialId), `${big.id} ${status(w, big.id)}, ${small.id} ${status(w, small.id)}`);
    const real = await processAssertion(w.db, w.cfoApproval(small.id, small.hash), w.now());
    d.check("cfo-still-approves", "containment", "the CFO's own passkey still approves the exact terms it signed", real.status === "approved", `${real.status}: ${real.message}`);
  },
};
