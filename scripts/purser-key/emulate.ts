// npm run purser-key:emulate [-- --interactive] [--screens DIR] [--tft]
//
// Runs the Purser Key emulator (hardware/purser-key/firmware) as the CFO's authenticator against Purser's own approval
// code, on an in-memory ledger: enrols its ES256 key as the hardware passkey and its ML-DSA-87 key as the post-quantum
// leg, binds them, proposes a fictional invoice payment, has the device show it and sign both legs, and runs the
// execution guard. Every screen is written as PNG. With --interactive you are the finger: each screen is saved, and
// Enter presses confirm (measured on the emulator's own clock: press too soon and it refuses), "c" then Enter cancels.
// Test money only: the payee, IBAN and amount are fictional, and nothing is paid.

import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { openDb } from "../../src/db/open.js";
import { canonicalTerms, TERMS_SCHEMA, termsHash, type Terms } from "../../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment, spkiSha256OfCose } from "../../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../../src/passkey/process.js";
import { checkPqLeg, finishPqLeg, pqBindHash, recordPqAssertion, startPqLeg } from "../../src/passkey/pqLeg.js";
import { challengeFor } from "../../src/passkey/webauthn.js";
import { beginExecution, createProposal } from "../../src/policy/approvals.js";
import { decodeAttestationObject, isoBase64URL, parseAuthenticatorData } from "@simplewebauthn/server/helpers";
import { PurserKeyEmulator, type Screen } from "./emulator.js";

const args = process.argv.slice(2);
const interactive = args.includes("--interactive");
const screens = args.includes("--screens") ? args[args.indexOf("--screens") + 1]! : join(tmpdir(), "purser-key-screens");
mkdirSync(screens, { recursive: true });
const RP = "purser.localhost";
const ORIGIN = "https://purser.localhost";
const C = { rpId: RP, origin: ORIGIN };
const PIN = "4071";
let n = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem =>
  ({ ticket: `emu-${++n}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: new Date().toISOString() });
const publicKeyOf = (r: { response: { attestationObject: string } }) =>
  isoBase64URL.fromBuffer(parseAuthenticatorData(decodeAttestationObject(isoBase64URL.toBuffer(r.response.attestationObject)).get("authData")).credentialPublicKey!);

const key = PurserKeyEmulator.start({ ...C, origins: [ORIGIN], simulatedClock: !interactive, screensDir: screens, geometry: args.includes("--tft") ? "tft" : "epaper", timeoutMs: interactive ? 120_000 : 5000 });
const rl = interactive ? createInterface({ input: process.stdin, output: process.stdout }) : null;
key.onScreen = (s: Screen) => {
  console.log(`  [screen] ${s.kind} / ${s.footer}${s.reason ? `: ${s.reason}` : ""}   (${join(screens, "latest.png")})`);
  if (rl && (s.footer === "press-to-sign" || s.footer === "press-to-confirm")) {
    rl.question("  Read the screen. Enter = press confirm, c = cancel: ", (a) => (a.trim() === "c" ? key.cancel() : key.press()));
  }
};
if (!interactive) key.autoPress = 2400;

try {
  console.log(`Purser Key emulator (software, test money only); screens in ${screens}`);
  await key.setPin(PIN);
  const db = openDb(":memory:");
  const { window, code } = openEnrolment(db, C);
  console.log("1. Make the ES256 approval key and enrol it as the CFO's passkey");
  const hw = await key.makeCredential({ ...C, challenge: window.challenge, alg: -7, pin: PIN });
  await processRegistration(db, item("registration", { code, credential: hw }), { label: "cfo" });
  confirmPasskey(db, fingerprintOf(spkiSha256OfCose(publicKeyOf(hw))));
  console.log("2. Make the ML-DSA-87 key and bind it as the post-quantum leg (both keys sign the binding)");
  const w = startPqLeg(db, { partner: hw.id, ...C });
  db.prepare("INSERT INTO pq_policy (key, value, at) VALUES ('pin_fallback', 'allowed', ?)").run(new Date().toISOString());
  const pq = await key.makeCredential({ ...C, challenge: w.challenge, alg: -50, pin: PIN });
  const bound = await key.approve({ ...C, challenge: challengeFor(pqBindHash(hw.id, pq.id, spkiSha256OfCose(publicKeyOf(pq)))), hwId: hw.id, pqId: pq.id, pin: PIN, bind: true });
  const fin = await finishPqLeg(db, { partner: hw.id, credential: pq, partner_binding: bound.credential, pq_binding: bound.pq });
  console.log(`   ${fin.ok ? `bound: ${fin.label}` : `refused: ${fin.reason}`}`);
  const terms: Terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: "P-0042", expires_at: new Date(Date.now() + 3_600_000).toISOString().replace(/\.\d{3}Z$/, "Z"),
    payee: "Demo Supplier GmbH", iban: "DE89370400440532013000", invoice_no: "DS-2026-0042", amount: "1850.00", currency: "EUR" };
  createProposal(db, { terms, createdBy: "payer" });
  const hash = termsHash(terms);
  console.log(`3. Approve EUR 1,850.00 to Demo Supplier GmbH (fictional), terms_sha256 ${hash.slice(0, 8)}...${hash.slice(-8)}`);
  const signed = await key.approve({ ...C, challenge: challengeFor(hash), hwId: hw.id, pqId: pq.id, pin: PIN, terms: canonicalTerms(terms) });
  const leg = await checkPqLeg(db, { keyId: hw.id, termsSha256: hash, pq: signed.pq });
  if (!leg.ok) throw new Error(leg.reason);
  const out = await processAssertion(db, item("assertion", { proposal_id: "P-0042", terms_sha256: hash, credential: signed.credential }, "P-0042"));
  if (out.status === "approved" && leg.leg) recordPqAssertion(db, { proposalId: "P-0042", termsSha256: hash, leg: leg.leg, pq: signed.pq, counter: leg.counter });
  console.log(`   Purser: ${out.status}${out.status === "approved" ? "" : ` (${"message" in out ? out.message : ""})`}`);
  beginExecution(db, "P-0042");
  console.log("4. The execution guard re-verified both signatures over the exact terms: it would pay (nothing is paid here).");
} catch (e) {
  console.error(`Refused or failed: ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  rl?.close();
  key.close();
}
