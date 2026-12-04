// Game day: the CFO's passkey (a phone or a YubiKey) is lost (docs/security/runbooks/lost-passkey.md). The drill assumes
// the worst case: whoever found it can use it. The response: at the runner, in person, the CFO enrols a new key in a
// replace window and confirms its fingerprint there; the lost key is revoked by that same step. Every signature of the
// lost key is refused from then on, and the new key approves. The runner's checkpoint key, whose backup is split
// (docs/security/recovery-keys.md), is recovered from two of its three shares with one share missing, to its key_id.

import { generateKeyPairSync } from "node:crypto";
import { keyIdOf, rawPublicKey } from "../audit/checkpoint.js";
import { splitSecret } from "../crypto/shamir.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../passkey/ledger.js";
import { processAssertion, processRegistration } from "../passkey/process.js";
import { challengeFor } from "../passkey/webauthn.js";
import { FakeAuthenticator } from "../redteam/authenticator.js";
import { ORIGIN, RP, redTeamWorld } from "../redteam/world.js";
import { runDrill } from "../recovery/drill.js";
import type { Drill, Scenario } from "./drill.js";

export const lostPasskey: Scenario = {
  id: "lost-passkey",
  title: "Lost passkey or YubiKey: revoke by re-enrolment, recover the split root",
  runbook: "docs/security/runbooks/lost-passkey.md",
  targetContainMs: 5_000,
  async run(d: Drill) {
    const w = await redTeamWorld();
    const lost = w.cfo;
    const p = w.propose();
    let counter = 100;
    const signWith = (a: FakeAuthenticator, id: string, hash: string) =>
      w.item("assertion", { proposal_id: id, terms_sha256: hash, credential: a.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: ++counter }) }, id);

    d.inject("the CFO's passkey is lost, and whoever holds it can sign with it");

    // Containment: a replace window opened at the runner, the new key enrolled and confirmed there; the lost one is revoked.
    const replacement = new FakeAuthenticator("cross-platform", { deviceBound: true });
    const { window, code } = openEnrolment(w.db, { rpId: RP, origin: ORIGIN, replace: true }, w.now());
    const reg = await processRegistration(w.db, w.item("registration", { code, credential: replacement.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP }) }), { label: "max" }, w.now());
    const confirmed = (() => { try { confirmPasskey(w.db, fingerprintOf(replacement.spkiSha256), w.now()); return "confirmed"; } catch (e) { return (e as Error).message; } })();
    const lostRow = w.db.prepare("SELECT status FROM passkeys WHERE credential_id = ?").get(lost.credentialId) as { status: string };
    d.check("lost-key-revoked", "containment", "the replacement is confirmed at the runner and the lost key is revoked in the same step", reg.status === "pending" && confirmed === "confirmed" && lostRow.status === "REVOKED", `registration ${reg.status}; ${confirmed}; lost key ${lostRow.status}`);

    const thief = await processAssertion(w.db, signWith(lost, p.id, p.hash), w.now());
    d.check("lost-key-refused", "refusal", "a signature of the lost key is refused", thief.status === "refused" && /revoked/.test(thief.message), `${thief.status}: ${thief.message}`);
    const thiefReplay = await processAssertion(w.db, signWith(lost, p.id, p.hash), w.now());
    d.check("lost-key-refused-again", "refusal", "and again on a second try (no counter trick reopens it)", thiefReplay.status === "refused", `${thiefReplay.status}: ${thiefReplay.message}`);

    const fresh = await processAssertion(w.db, signWith(replacement, p.id, p.hash), w.now());
    d.check("replacement-approves", "recovery", "the replacement key approves the exact terms", fresh.status === "approved", `${fresh.status}: ${fresh.message}`);

    // The split root: one of three shares is gone with the lost bag; two custodians recover the checkpoint key.
    const { privateKey } = generateKeyPairSync("ed25519");
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const keyId = keyIdOf(rawPublicKey(privateKey));
    const split = splitSecret(new TextEncoder().encode(pem), { k: 2, n: 3 });
    const drill = runDrill({ root: "test", kind: "ed25519-pkcs8-pem", expected: keyId, shares: [{ share: split.shares[1]!, custody: "bank-vault" }, { share: split.shares[2]!, custody: "second-person" }] });
    d.check("root-recovered", "recovery", "two of three shares recover the checkpoint key to its key_id, with one share missing", drill.verdict === "pass", `${drill.verdict}: ${drill.fingerprint.recovered ?? drill.problem}`);
    const one = runDrill({ root: "test", kind: "ed25519-pkcs8-pem", expected: keyId, shares: [{ share: split.shares[1]!, custody: "bank-vault" }] });
    d.check("one-share-recovers-nothing", "refusal", "one share alone recovers nothing", one.verdict === "fail" && one.problem !== null && one.problem.startsWith("too_few_shares"), one.problem ?? "recovered");
  },
};
