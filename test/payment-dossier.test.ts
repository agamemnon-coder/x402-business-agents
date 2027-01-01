// The per-payment authorisation dossier (src/dossier/, npm run dossier, GET /v1/engine/proposals/{id}/dossier): for an
// auditor or a bank dispute, one payment's whole case from the ledger: the payee and amount, the exact terms and their
// hash, who signed them (the passkey's id and label) and when, the CFO policy in force, the checks that ran and what they
// found, the rail's transfer id and status, the audit rows with the chain head and the signed checkpoint, and how to
// check it offline. Built on a test ledger the demo flow fills (an invoice e-mailed in, read, checked, proposed, signed
// with a software passkey, paid on the fake Airwallex sandbox): test money only. Held to: every figure is the ledger's;
// the dossier verifies offline from its own text; one changed cent, one changed audit row or one changed signature fails.
import "./support/fixedDay.js";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign as edSign, type KeyObject } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { type Checkpoint, checkpointId, keyIdOf, rawPublicKey, signatureValid, signCheckpoint, signIntent } from "../src/audit/checkpoint.js";
import { seedTreasury } from "../src/agents/euroBill.js";
import { ingestEmail, type InboxDeps } from "../src/ap/inbox.js";
import { TRUSTED_AUTHSERV } from "../src/lib/mailAuth.js";
import { payApInvoice, syncPayments } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoices } from "../src/ap/store.js";
import { useHostedCheckpoints, withPq, writeCheckpoint, type CheckpointSigner } from "../src/audit/checkpointer.js";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { DOSSIER_FORMAT, paymentDossier, readDossier, type PaymentDossier } from "../src/dossier/dossier.js";
import { dossierPdf } from "../src/dossier/pdf.js";
import { signDossier } from "../src/dossier/signature.js";
import { closingWords, verifyDossier, verifyDossierText } from "../src/dossier/verify.js";
import { simulatePqMissing } from "../src/audit/pq.js";
import { executePolicyChange, proposePolicyChange } from "../src/executors/policyChange.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { SEAL_KEY_ENV, useEnrolmentSealKey } from "../src/passkey/seal.js";
import { ensurePqLegTables, finishPqLeg, legById, pqBindHash, recordPqAssertion, startPqLeg } from "../src/passkey/pqLeg.js";
import { SEAL_KEY_FILE } from "../src/passkey/sealKeyFile.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { PQ_PIN_FALLBACK_KEY, PQ_REQUIRED_KEY } from "../src/policy/pqPolicyRule.js";
import { approvalSignatureRefusal } from "../src/policy/signedApproval.js";
import { sha256Hex, TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { setSystemDefaultAloneLimit, TRIAL_DEFAULT_LABEL } from "../src/policy/aloneLimit.js";
import { approveWithinLimit, createProposal, decide, nextProposalId } from "../src/policy/approvals.js";
import { EN } from "./fakes/apInvoices.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";
import { canonicalTerms, RECEIPT_FORMAT } from "../src/try/receipt.js";
import { useCheckpointKey, type CheckpointFixture } from "./support/checkpointKey.js";
import { forger } from "./support/forgedApproval.js";
import { SoftLeg } from "./support/pqLeg.js";
import { approveSigned, TEST_ORIGIN, TEST_RP, testPasskey } from "./support/signedApproval.js";
import { withTestDefaults } from "./support/testDefaults.js";

// The executor checks the terms against the real clock, so the world runs on it too.
const now = new Date();
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
const pass = `ARC-Authentication-Results: i=1; ${TRUSTED_AUTHSERV}; dkim=pass header.d=bergtex.example; spf=pass smtp.mailfrom=billing@bergtex.example; dmarc=pass header.from=bergtex.example\r\n`;

let fx: CheckpointFixture;
let db: DB;
let proposalId = "";
let invoiceId = "";
let credentialId = "";
let dossier: PaymentDossier;
const copy = (d: PaymentDossier) => JSON.parse(JSON.stringify(d)) as PaymentDossier;
const failed = (d: unknown) => verifyDossier(d).checks.filter((c) => !c.ok).map((c) => c.check);

beforeAll(async () => {
  fx = useCheckpointKey();
  db = openDb(":memory:");
  const awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  const deps: InboxDeps = { dir: fx.dir, reader: parserOnly, now: () => now };
  await ingestEmail(db, deps, Buffer.from(pass + emlWith(await pdfOf(EN), "BTX-2026-21.pdf").toString("latin1").replace("accounts@supplier.example", "billing@bergtex.example"), "latin1"), {}, "email");
  invoiceId = apInvoices(db)[0]!.id;
  const out = await payApInvoice(db, awx, invoiceId, now);
  if (out.kind !== "proposed") throw new Error(`not proposed: ${JSON.stringify(out)}`);
  proposalId = out.proposal.proposal_id;
  credentialId = testPasskey(db, "max", now).credentialId;
  approveSigned(db, proposalId, now, "max");
  await executeInvoicePayment(db, awx, awx, proposalId);
  await syncPayments(db, { now: () => now });
  writeCheckpoint(db);
  dossier = paymentDossier(db, proposalId)!;
}, 120_000);
afterAll(() => fx.restore());

describe("the dossier of a paid invoice", () => {
  it("names the payee, the amount and the exact terms with their hash and the passkey's challenge", () => {
    const terms = db.prepare("SELECT terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string; terms_sha256: string };
    expect(dossier.format).toBe(DOSSIER_FORMAT);
    expect(dossier.note).toMatch(/test money/i);
    expect(dossier.payment).toMatchObject({ proposal_id: proposalId, kind: "invoice_payment", status: "EXECUTED", payee: "Bergtex Textil GmbH", amount: "1850.00", currency: "EUR" });
    expect(dossier.payment.account).toMatch(/3000/);
    expect(dossier.payment.account).not.toMatch(/DE89/);
    expect(dossier.terms).toMatchObject({ sha256: terms.terms_sha256, recomputed_sha256: terms.terms_sha256, match: true });
    expect(dossier.terms.terms).toEqual(JSON.parse(terms.terms_json));
    expect(dossier.terms.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("says who signed, with which passkey, and when, and that the stored signature verifies now", () => {
    expect(dossier.approvals).toHaveLength(1);
    const a = dossier.approvals[0]!;
    expect(a).toMatchObject({ decision: "APPROVED", method: "passkey", approved_sha256: dossier.terms.sha256 });
    expect(a.passkeys).toEqual([expect.objectContaining({ credential_id: credentialId, label: "max", outcome: "APPROVED" })]);
    expect(Date.parse(a.at)).not.toBeNaN();
    expect(dossier.signature).toMatchObject({ verifies: true });
    // The signed assertion is in the dossier, so it can be checked offline.
    expect(a.passkeys[0]!.receipt).toMatchObject({ terms_sha256: dossier.terms.sha256, credential_id: credentialId });
  });

  it("holds the CFO policy in force when it was filed and when it was signed", () => {
    expect(dossier.policy.at_approval).toMatchObject({ version: expect.any(Number), sha256: expect.stringMatching(/^[0-9a-f]{64}$/), intact: true });
    expect(Object.keys(dossier.policy.at_approval!.values)).toEqual(expect.arrayContaining(["ap.alone_eur", "approval.four_eyes_eur", "approval.two_people_multiple"]));
    expect(dossier.policy.at_proposal).toMatchObject({ intact: true });
  });

  it("lists the checks that ran and what they found, with how the e-mail was authenticated", () => {
    expect(dossier.checks.invoices).toEqual([expect.objectContaining({ id: invoiceId, invoice_no: "BTX-2026-21", status: "paid", mail_auth: expect.stringMatching(/^pass/) })]);
    expect(dossier.checks.invoices[0]!.findings).toEqual(expect.any(Array));
    expect(dossier.checks.guard.length).toBeGreaterThan(0);
  });

  it("gives the rail's transfer id and status", () => {
    expect(dossier.rail.transfers).toEqual([expect.objectContaining({ status: "PAID", amount: "1850.00", currency: "EUR", transfer_id: expect.any(String) })]);
    expect(dossier.rail.transfers[0]!.transfer_id).not.toBe("");
  });

  it("carries the audit rows of this payment, the chain head and the signed checkpoint that covers them", () => {
    const events = dossier.audit.rows.map((r) => r.event);
    expect(events).toEqual(expect.arrayContaining(["proposal.created", "proposal.approved"]));
    const last = db.prepare("SELECT seq, row_hash FROM audit_log ORDER BY seq DESC LIMIT 1").get() as { seq: number; row_hash: string };
    expect(dossier.audit.chain).toMatchObject({ ok: true, head: last.row_hash });
    expect(dossier.audit.checkpoint).toMatchObject({ signature_valid: true, covers_rows: true });
    expect(dossier.audit.checkpoint!.entries).toBeGreaterThanOrEqual(Math.max(...dossier.audit.rows.map((r) => r.seq)));
    expect(dossier.verify.join("\n")).toMatch(/npm run dossier -- --verify/);
  });

  it("is found by the invoice's id too, and is null for an id the ledger does not hold", () => {
    expect(paymentDossier(db, invoiceId)!.payment.proposal_id).toBe(proposalId);
    expect(paymentDossier(db, "P-9999")).toBeNull();
  });
});

describe("checking a dossier offline", () => {
  it("verifies from its own text: the terms hash, the passkey signature, every audit row's hash and the checkpoint", () => {
    const r = verifyDossier(JSON.parse(JSON.stringify(dossier)), { trusted: [fx.key.publicKey] });
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    expect(r).toMatchObject({ ok: true, verdict: "valid" });
    expect(r.checks.map((c) => c.check)).toEqual(expect.arrayContaining(["format", "terms hash", "payment block", "signature 1", "audit rows", "company signature", "checkpoint"]));
    // Its rows are this payment's only: they do not run on to the signed head, and the company's signature vouches for them.
    expect(dossier.audit.rows.at(-1)!.seq - dossier.audit.rows[0]!.seq).toBeGreaterThan(dossier.audit.rows.length - 1);
  });

  it("fails on rows of two companies, each with a right hash (P14-002)", () => {
    const tagged = (tag: (i: number) => string) => {
      const d = JSON.parse(JSON.stringify(dossier)) as PaymentDossier, rows = d.audit.rows.sort((x, y) => x.seq - y.seq);
      rows.forEach((r, i) => {
        r.payload = { ...r.payload, ledger_tenant: tag(i) };
        if (i && rows[i - 1]!.seq === r.seq - 1) r.prev_hash = rows[i - 1]!.row_hash;
        r.row_hash = sha256Hex(r.prev_hash + jcs({ seq: r.seq, ts: r.ts, actor: r.actor, event: r.event, subject: r.subject, payload: r.payload } as unknown as Json));
      });
      return verifyDossier(d).checks.find((c) => c.check === "audit rows")!;
    };
    expect(tagged(() => "a".repeat(32)).ok).toBe(true);
    expect(tagged((i) => (i === 1 ? "b" : "a").repeat(32))).toMatchObject({ ok: false, detail: expect.stringContaining("the row names another company than the rows before it") as string });
  });

  it("fails on one cent changed in the terms, one audit row changed, or a signature changed", () => {
    const cent = copy(dossier);
    (cent.terms.terms as Record<string, unknown>).amount = "1850.01";
    expect(failed(cent)).toContain("terms hash");
    const row = copy(dossier);
    row.audit.rows[0]!.payload = { ...row.audit.rows[0]!.payload, changed: "yes" };
    expect(failed(row)).toContain("audit rows");
    const sig = copy(dossier);
    const s = sig.approvals[0]!.passkeys[0]!.receipt!.assertion.signature;
    sig.approvals[0]!.passkeys[0]!.receipt!.assertion.signature = `${s.slice(0, 10)}${s[10] === "A" ? "B" : "A"}${s.slice(11)}`;
    expect(failed(sig)).toContain("signature 1");
    expect(verifyDossier({ format: "something else" }).ok).toBe(false);
  });
});

/** npm run dossier, as a person runs it. */
const cli = (args: string[], env: NodeJS.ProcessEnv = {}) => {
  try {
    return { code: 0, out: execFileSync(process.execPath, ["--import", "tsx", resolve(import.meta.dirname, "../src/cli/dossier.ts"), ...args], { encoding: "utf8", env: { ...process.env, PURSER_CHECKPOINT_TRUST: "", ...env }, stdio: ["ignore", "pipe", "pipe"] }) };
  } catch (e) { const x = e as { status: number; stdout: string; stderr: string }; return { code: x.status, out: `${x.stdout}${x.stderr}` }; }
};

describe("npm run dossier -- --verify", () => {
  it("says VALID with the company's checkpoint key pinned, and NOT VALID with another key or a changed cent", () => {
    const file = join(fx.dir, "dossier.json");
    writeFileSync(file, JSON.stringify(dossier));
    const ok = cli(["--verify", file, "--trust", dossier.audit.checkpoint!.public_key]);
    expect(ok.code, ok.out).toBe(0);
    expect(ok.out).toMatch(/^VALID: /m);
    expect(cli(["--verify", file, "--trust", rawPublicKey(generateKeyPairSync("ed25519").privateKey)]).code).toBe(1);
    const cent = copy(dossier);
    (cent.terms.terms as Record<string, unknown>).amount = "1850.01";
    writeFileSync(file, JSON.stringify(cent));
    const bad = cli(["--verify", file]);
    expect(bad.code).toBe(1);
    expect(bad.out).toMatch(/^NOT VALID: .*terms hash/m);
  }, 120_000);

  it("a second dossier in the same file, where the signature does not reach, is NOT VALID: under a field named __proto__ at any depth, or a field given twice", () => {
    const file = join(fx.dir, "two.json"), text = JSON.stringify(dossier), other = JSON.stringify(invented(dossier)), trusted = [dossier.audit.checkpoint!.public_key];
    const twice = text.replace('"payment":{', `"payment":${JSON.stringify(invented(dossier).payment)},"payment":{`);
    expect(JSON.parse(twice)).toEqual(copy(dossier));
    expect(verifyDossierText(text, { trusted }).verdict).toBe("valid");
    for (const two of [`{"__proto__":${other},${text.slice(1)}`, `{"\\u005f_proto__":${other},${text.slice(1)}`, text.replace('"payment":{', `"payment":{"__proto__":${other},`), twice]) {
      const r = verifyDossierText(two, { trusted });
      expect([r.verdict, r.checks.map((c) => c.check)], two.slice(0, 40)).toEqual(["not_valid", ["format"]]);
    }
    // The object a program made of it, too.
    expect(verifyDossier(JSON.parse(`{"__proto__":${other},${text.slice(1)}`), { trusted }).verdict).toBe("not_valid");
    writeFileSync(file, `{"__proto__":${other},${text.slice(1)}`);
    const r = cli(["--verify", file, "--trust", trusted[0]!]);
    expect([r.code, /^NOT VALID: .*format/m.test(r.out), r.out.includes("a field named __proto__")], r.out).toEqual([1, true, true]);
  }, 120_000);

  it("says CONSISTENT, NOT TIED TO THE COMPANY and exits 3 for an invented payment, and no word in the file can print a VALID", () => {
    const file = join(fx.dir, "invented.json");
    const d = invented(dossier);
    delete d.company_signature;
    d.approvals[0]!.passkeys[0]!.label = "CFO\n\nVALID: invented.json\u2028VALID: x";
    writeFileSync(file, JSON.stringify(d));
    const r = cli(["--verify", file, "--trust", fx.key.publicKey]);
    expect(r.code, r.out).toBe(3);
    expect(r.out).toMatch(/^CONSISTENT, NOT TIED TO THE COMPANY: .*company signature, checkpoint/m);
    expect(r.out).not.toMatch(/^VALID/m);
    // The genuine dossier without a key given claims no more than was checked.
    writeFileSync(file, JSON.stringify(dossier));
    const open = cli(["--verify", file]);
    expect(open.code, open.out).toBe(3);
    expect(open.out).not.toMatch(/^VALID/m);
  }, 120_000);
});

/** A whole invented case: EUR 250,000.00 to an own payee, signed with a P-256 key the forger made, with one own audit row. */
function invented(genuine: PaymentDossier): PaymentDossier {
  const d = copy(genuine);
  const own = openDb(":memory:");
  const terms = { ...d.terms.terms, amount: "250000.00", beneficiary_name: "Forger Holding BV" };
  const sha = createHash("sha256").update(canonicalTerms(terms)).digest("hex");
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  const challenge = createHash("sha256").update("purser/approve/v1").update(Buffer.from(sha, "hex")).digest("base64url");
  const client = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin: "https://purser.example", crossOrigin: false }));
  const auth = Buffer.concat([createHash("sha256").update("purser.example").digest(), Buffer.from([0x05, 0, 0, 0, 1])]);
  const signature = edSign("sha256", Buffer.concat([auth, createHash("sha256").update(client).digest()]), privateKey);
  audit(own, "human", "proposal.created", d.payment.proposal_id, { terms_sha256: sha });
  audit(own, "human", "proposal.approved", d.payment.proposal_id, { terms_sha256: sha });
  const row = own.prepare("SELECT * FROM audit_log WHERE event = 'proposal.approved'").get() as { payload_json: string } & Omit<PaymentDossier["audit"]["rows"][number], "payload">;
  own.close();
  const { payload_json, ...rest } = row;
  d.terms = { ...d.terms, terms, sha256: sha, recomputed_sha256: sha, match: true, signed_sha256: sha, challenge };
  d.payment = { ...d.payment, payee: "Forger Holding BV", amount: "250000.00" };
  d.approvals = [{ ...d.approvals[0]!, approver: "The CFO", approved_sha256: sha, cosigners: [], passkeys: [{
    credential_id: "Zm9yZ2VkLWtleQ", label: "CFO iPhone", outcome: "APPROVED", verified_at: d.made_at, counter: 1,
    receipt: {
      receipt: RECEIPT_FORMAT, challenge_scheme: "v1", note: "test money", terms_sha256: sha, algorithm: "ES256", public_key: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y },
      credential_id: "Zm9yZ2VkLWtleQ", rp_id: "purser.example", origin: "https://purser.example",
      assertion: { authenticatorData: auth.toString("base64url"), clientDataJSON: client.toString("base64url"), signature: signature.toString("base64url") }, verified_by_server_at: d.made_at,
    },
  }] }];
  d.audit = { ...d.audit, rows: [{ ...rest, payload: JSON.parse(payload_json) as Record<string, unknown> }] };
  return d;
}

const pin = () => ({ trusted: [fx.key.publicKey] });
/** As it came before dossiers were signed, or with the signature cut off. */
const unsigned = (d: PaymentDossier) => { const c = copy(d); delete c.company_signature; return c; };
const signerOf = (key: KeyObject): CheckpointSigner => withPq({ key, publicKey: rawPublicKey(key), keyId: keyIdOf(rawPublicKey(key)) });
/** Signed again by the company's own key (or another), as a dossier with this content would have been. */
const resigned = (d: PaymentDossier, key: KeyObject = fx.key.key) => signDossier(unsigned(d), { signer: signerOf(key) });
const notOk = (d: unknown) => verifyDossier(d, pin()).checks.filter((c) => !c.ok);
/** The checks that found a fault, without those that only say the paper is not tied to the company. */
const faults = (d: unknown) => notOk(d).filter((c) => !c.not_tied).map((c) => c.check);

describe("an invented or altered dossier is never VALID with the company's key pinned", () => {
  it("an invented row and approval beside a genuine checkpoint: consistent, not tied to the company", () => {
    const d = unsigned(invented(dossier));
    expect(d.audit.rows[0]!.seq).toBeLessThan(d.audit.checkpoint!.entries);
    const r = verifyDossier(d, pin());
    expect(r).toMatchObject({ ok: false, verdict: "not_tied" });
    expect(notOk(d).map((c) => c.check)).toEqual(["company signature", "checkpoint"]);
    expect(notOk(d)[1]!.detail).toMatch(/is genuine .*not shown to be under it/);
    expect(closingWords(r, "f.json")).toMatch(/^CONSISTENT, NOT TIED TO THE COMPANY: f\.json/);
    // With the genuine dossier's signature left on it, it was plainly changed.
    expect(verifyDossier(invented(dossier), pin()).verdict).toBe("not_valid");
  });

  it("the checkpoint removed, with the signature or without it", () => {
    const cut = copy(dossier);
    cut.audit.checkpoint = null;
    expect(verifyDossier(cut, pin()).verdict).toBe("not_valid");
    expect(notOk(cut).map((c) => c.check)).toContain("company signature");
    expect(verifyDossier(unsigned(cut), pin()).verdict).toBe("not_tied");
  });

  it("the signature removed: an old dossier stays readable and gets the honest verdict", () => {
    for (const d of [unsigned(dossier), { ...unsigned(dossier), company_signature: { signed: false as const, reason: "x" } }]) {
      const r = verifyDossier(d, pin());
      expect(r.verdict).toBe("not_tied");
      expect(r.checks.filter((c) => c.not_tied).map((c) => c.check)).toEqual(["company signature", "checkpoint"]);
    }
  });

  it("the signature made by another key", () => {
    const d = resigned(dossier, generateKeyPairSync("ed25519").privateKey);
    expect(d.company_signature).toMatchObject({ signed: true });
    expect(verifyDossier(d, pin()).verdict).toBe("not_valid");
    expect(notOk(d).map((c) => c.detail).join()).toMatch(/not a pinned key/);
    // Another key's signature under the company's name does not verify at all.
    const named = copy(dossier);
    named.company_signature = { ...d.company_signature!, ...(dossier.company_signature!.signed ? { key_id: dossier.company_signature!.key_id, public_key: fx.key.publicKey } : {}) } as typeof named.company_signature;
    expect(notOk(named).map((c) => c.detail).join()).toMatch(/does not verify with key/);
  });

  it("a changed payment.amount or payment.payee, signed or not", () => {
    for (const change of [{ amount: "1.00" }, { payee: "Someone Else GmbH" }, { account: "•••• 9999" }, { currency: "USD" }]) {
      const d = copy(dossier);
      Object.assign(d.payment, change);
      expect(faults(d)).toEqual(["payment block", "company signature"]);
      expect(verifyDossier(unsigned(d), pin()).verdict).toBe("not_valid");
    }
    // What the terms do not hold is held by the signature: the status, the transfer, a passkey's label.
    const status = copy(dossier);
    status.payment.status = "REJECTED";
    const rail = copy(dossier);
    rail.rail.transfers[0]!.transfer_id = "another";
    for (const d of [status, rail]) expect(faults(d)).toEqual(["company signature"]);
  });

  it("an invented row linked to the signed head by hashes only", () => {
    const d = unsigned(invented(dossier)) as PaymentDossier & { audit: { links?: unknown } };
    const last = d.audit.rows.at(-1)!, cp = d.audit.checkpoint!;
    const links = Array.from({ length: cp.entries - last.seq }, (_, i) => ({ seq: last.seq + 1 + i, prev_hash: i ? "ab".repeat(32) : last.row_hash, row_hash: last.seq + 1 + i === cp.entries ? cp.head : "ab".repeat(32) }));
    d.audit.links = links;
    expect(verifyDossier(d, pin()).verdict).toBe("not_tied");
    // The same links given as rows: a row without its body hashes to nothing.
    delete d.audit.links;
    d.audit.rows.push(...links as PaymentDossier["audit"]["rows"]);
    expect(verifyDossier(d, pin()).verdict).toBe("not_valid");
  });

  it("a checkpoint's or an intent's signature moved onto a dossier, and a dossier's onto a checkpoint", () => {
    const s = signerOf(fx.key.key);
    const { signature_valid: _v, covers_rows: _c, matches_ledger: _m, ...cp } = dossier.audit.checkpoint!;
    expect(signatureValid(cp as Checkpoint)).toBe(true);
    const intent = signIntent({ v: "purser.checkpoint-intent/v1", seq: 1, row_hash: "a".repeat(64), ts: dossier.made_at, key_id: s.keyId, public_key: s.publicKey }, s.key, s.pq);
    const own = dossier.company_signature as Extract<NonNullable<PaymentDossier["company_signature"]>, { signed: true }>;
    for (const other of [cp, intent]) {
      const d = { ...copy(dossier), company_signature: { ...own, sig: other.sig, pq_sig: other.pq_sig } };
      expect(verifyDossier(d, pin()).verdict).toBe("not_valid");
      expect(faults(d)).toEqual(["company signature"]);
      // Each half alone is refused too: the ML-DSA context is the dossier's own.
      expect(notOk({ ...d, company_signature: { ...own, pq_sig: other.pq_sig } })[0]!.detail).toMatch(/ML-DSA-65 half does not verify/);
    }
    expect(signatureValid({ ...cp, sig: own.sig, pq_sig: own.pq_sig } as Checkpoint)).toBe(false);
    // The key signing the bare JSON, as a checkpoint is signed, is no dossier signature either.
    const { sig: _s, pq_sig: _p, ...who } = own;
    const raw = edSign(null, Buffer.from(jcs({ ...copy(dossier), company_signature: who } as unknown as Json)), fx.key.key).toString("base64url");
    expect(faults({ ...copy(dossier), company_signature: { ...own, sig: raw } })).toEqual(["company signature"]);
  });

  it("the post-quantum half stripped, or a pinned ML-DSA key that did not sign", () => {
    const own = dossier.company_signature as Extract<NonNullable<PaymentDossier["company_signature"]>, { signed: true }>;
    expect(own.sig_scheme).toBe("ed25519+ml-dsa-65");
    const { pq_sig: _p, pq_public_key: pq, ...ed } = own;
    expect(verifyDossier({ ...copy(dossier), company_signature: { ...ed, pq_public_key: pq } }, pin()).verdict).toBe("not_valid");
    expect(verifyDossier({ ...copy(dossier), company_signature: { ...ed, sig_scheme: "ed25519" } }, pin()).verdict).toBe("not_valid");
    // A forger of Ed25519 alone, beside the company's hybrid checkpoint: a step down is refused.
    const { pq: _q, ...edOnly } = signerOf(fx.key.key);
    expect(notOk(signDossier(unsigned(dossier), { signer: edOnly }))[0]!.detail).toMatch(/weaker suite/);
    expect(verifyDossier(dossier, { trusted: [fx.key.publicKey, pq!] }).verdict).toBe("valid");
    expect(verifyDossier(dossier, { trusted: [fx.key.publicKey, signerOf(generateKeyPairSync("ed25519").privateKey).pq!.publicKey] }).verdict).toBe("not_valid");
    expect(verifyDossier(dossier, { trusted: ["not a key"] }).verdict).toBe("not_valid");
  });

  it("without a pinned key nothing is VALID, however good the signatures", () => {
    for (const d of [dossier, unsigned(invented(dossier)), resigned(invented(dossier), generateKeyPairSync("ed25519").privateKey)]) {
      const r = verifyDossier(d);
      expect(r).toMatchObject({ ok: false, verdict: "not_tied" });
      expect(closingWords(r, "f.json")).not.toMatch(/(^|\n)VALID/);
    }
  });

  it("the company's signature without any checkpoint: signed, but not tied to its audit log", () => {
    const none = copy(dossier);
    none.audit.checkpoint = null;
    const r = verifyDossier(resigned(none), pin());
    expect(r.verdict).toBe("not_tied");
    expect(r.checks.filter((c) => !c.ok).map((c) => c.check)).toEqual(["checkpoint"]);
    expect(closingWords(r, "f.json")).toMatch(/^CONSISTENT, NOT TIED TO THE COMPANY'S AUDIT LOG/);
  });

  it("the post-quantum library missing here: no verdict on the paper, and the closing words say what to install", () => {
    simulatePqMissing(true);
    try {
      const r = verifyDossier(dossier, pin());
      expect(r).toMatchObject({ ok: false, verdict: "not_tied" });
      const words = closingWords(r, "f.json");
      expect(words).toMatch(/^NOT FULLY CHECKED: f\.json.*\n.*ML-DSA.*not checked here.*@noble\/post-quantum/);
      expect(words).not.toMatch(/Ask the company|(^|\n)VALID/);
      expect(r.checks.filter((c) => !c.ok).map((c) => c.check)).toEqual(["company signature", "checkpoint"]);
      // The Ed25519 half is still held: a changed cent, a changed checkpoint and another key are NOT VALID here too.
      const cent = copy(dossier);
      cent.payment.amount = "1.00";
      const head = copy(dossier);
      head.audit.checkpoint!.head = "c".repeat(64);
      for (const x of [cent, head]) expect(verifyDossier(x, pin()).verdict).toBe("not_valid");
      expect(verifyDossier(dossier, { trusted: [rawPublicKey(generateKeyPairSync("ed25519").privateKey)] }).verdict).toBe("not_valid");
    } finally { simulatePqMissing(false); }
    expect(verifyDossier(dossier, pin()).verdict).toBe("valid");
  });

  it("the post-quantum library missing here: a dossier another hybrid key signed is NOT VALID, with the company's genuine checkpoint or with none", () => {
    const none = copy(dossier);
    none.audit.checkpoint = null;
    const stranger = generateKeyPairSync("ed25519").privateKey;
    const ownPq = signerOf(fx.key.key).pq!.publicKey, otherPq = signerOf(stranger).pq!.publicKey;
    const papers = [dossier, none].map((d) => ({ theirs: resigned(d, stranger), ours: resigned(d) }));
    simulatePqMissing(true);
    try {
      for (const { theirs, ours } of papers) {
        expect(theirs.company_signature).toMatchObject({ sig_scheme: "ed25519+ml-dsa-65" });
        const r = verifyDossier(theirs, pin());
        expect(r.verdict).toBe("not_valid");
        expect(faults(theirs)).toEqual(["company signature"]);
        expect(detailOf(theirs, "company signature")).toMatch(/not a pinned key/);
        expect(closingWords(r, "f.json")).toMatch(/^NOT VALID: f\.json/);
        // The company's own stays open; with another ML-DSA key pinned beside its Ed25519 one, it is another key again.
        expect(faults(ours)).toEqual([]);
        expect(verifyDossier(ours, { trusted: [fx.key.publicKey, ownPq] })).toMatchObject({ ok: false, verdict: "not_tied" });
        expect(verifyDossier(ours, { trusted: [fx.key.publicKey, otherPq] }).verdict).toBe("not_valid");
        // Nothing pinned: whose key it is stays open, and so does its ML-DSA half.
        expect(verifyDossier(theirs)).toMatchObject({ ok: false, verdict: "not_tied" });
      }
    } finally { simulatePqMissing(false); }
  });

  it("rows written after the latest checkpoint: the company's signature vouches for them, and without it nothing does", () => {
    const { signature_valid, matches_ledger, covers_rows: _c, sig: _s, pq_sig: _p, ...cp } = dossier.audit.checkpoint!;
    const s = signerOf(fx.key.key), first = dossier.audit.rows[0]!;
    const early = copy(dossier);
    early.audit.checkpoint = { ...signCheckpoint({ ...cp, n: 1, entries: first.seq, head: first.row_hash, prev: checkpointId(cp as Checkpoint) }, s.key, s.pq), signature_valid, matches_ledger, covers_rows: false };
    const r = verifyDossier(resigned(early), pin());
    expect(r.verdict).toBe("valid");
    expect(r.checks.find((c) => c.check === "checkpoint")!.detail).toMatch(/written after that checkpoint/);
    expect(verifyDossier(unsigned(early), pin()).verdict).toBe("not_tied");
  });

  it("rows that run unbroken to the signed head, but no company signature: still not VALID", () => {
    const d = unsigned(dossier);
    d.audit.rows = (db.prepare("SELECT * FROM audit_log WHERE seq <= ? ORDER BY seq").all(d.audit.checkpoint!.entries) as ({ payload_json: string } & Omit<PaymentDossier["audit"]["rows"][number], "payload">)[])
      .map(({ payload_json, ...r }) => ({ ...r, payload: JSON.parse(payload_json) as Record<string, unknown> }));
    const r = verifyDossier(d, pin());
    expect(r.checks.filter((c) => !c.ok).map((c) => c.check)).toEqual(["company signature"]);
    expect(r.checks.find((c) => c.check === "checkpoint")!.detail).toMatch(/run unbroken to it/);
    expect(r.verdict).toBe("not_tied");
  });

  it("a paper that is no dossier, or has a hole in it, is NOT VALID and never throws", () => {
    for (const x of [null, [], { format: DOSSIER_FORMAT }, { ...copy(dossier), payment: null }, { ...copy(dossier), approvals: [null] }, { ...copy(dossier), company_signature: "yes" }]) expect(verifyDossier(x, pin()).verdict).toBe("not_valid");
  });
});

/** A ledger with one payment waiting for the CFO, checkpointed by the company's key. */
function pendingLedger(own = openDb(":memory:")) {
  const id = nextProposalId(own);
  const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: new Date(now.getTime() + 3_600_000).toISOString(), amount: "120.00", currency: "EUR", vendor: "Bergtex Textil GmbH", invoice_no: "BTX-2026-30" } as Terms;
  const sha = createProposal(own, { terms, createdBy: "treasury" }, now).terms_sha256;
  writeCheckpoint(own);
  /** The dossier as its reader gets it. */
  const read = () => JSON.parse(JSON.stringify(paymentDossier(own, id))) as PaymentDossier;
  return { own, id, sha, read };
}
const { forgeRow, forgeApproval, forgePasskeyApproval } = forger(now);
const detailOf = (d: unknown, check: string) => verifyDossier(d, pin()).checks.find((c) => c.check === check)?.detail ?? "";

describe("an approval that does not stand is never VALID, though the company's key signed the dossier", () => {
  it.each(["web", "passkey", "policy"])("an approval row by '%s' and its audit row written into the ledger by someone without a key", (method) => {
    const { own, id, sha, read } = pendingLedger();
    expect(verifyDossier(read(), pin()).verdict).toBe("valid");
    forgeApproval(own, id, sha, method);
    own.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(id);
    forgeRow(own, id, "proposal.approved", { terms_sha256: sha });
    const d = read();
    // The checkpoint check sees nothing wrong (no money row), so the company's key signs what its ledger says.
    expect(d.company_signature).toMatchObject({ signed: true });
    expect(d.signature.verifies).toBe(false);
    const r = verifyDossier(d, pin());
    expect(r.verdict).toBe("not_valid");
    expect(faults(d)).toContain("approval stands");
    expect(detailOf(d, "approval stands")).toContain(d.signature.detail);
    expect(closingWords(r, "f.json")).toMatch(/^NOT VALID: f\.json \(.*approval stands/);
    expect(detailOf(d, "signatures")).not.toMatch(/not approved yet/);
    if (method !== "policy") expect(detailOf(d, "signatures")).not.toMatch(/CFO's policy/);
    own.close();
  });

  it("a payment marked approved or paid with no approval on record at all", () => {
    const { own, id, sha, read } = pendingLedger();
    forgeRow(own, id, "proposal.approved", { terms_sha256: sha });
    for (const status of ["APPROVED", "EXECUTING", "EXECUTED", "FAILED"]) {
      own.prepare("UPDATE proposals SET status = ? WHERE proposal_id = ?").run(status, id);
      const d = read();
      expect(d.company_signature).toMatchObject({ signed: true });
      expect(faults(d)).toEqual(["approval stands"]);
      expect(detailOf(d, "approval stands")).toContain(status);
    }
    own.close();
  });

  it("the dossier's own words that it does not stand, another method, or no words at all", () => {
    const says = resigned({ ...copy(dossier), signature: { verifies: false, detail: "its key was revoked", by: null, signed_in: null } });
    expect(faults(says)).toEqual(["approval stands"]);
    expect(detailOf(says, "approval stands")).toMatch(/its key was revoked/);
    const typed = copy(dossier);
    typed.approvals[0]!.method = "cli";
    expect(faults(resigned(typed))).toEqual(["approval stands"]);
    for (const signature of [undefined, null, { verifies: "true", detail: "x" }]) expect(faults(resigned({ ...copy(dossier), signature } as unknown as PaymentDossier))).toEqual(["approval stands"]);
  });

  it("a waiting, a rejected and a policy-approved payment stay VALID, each in its own words", () => {
    const waiting = pendingLedger();
    const w = waiting.read();
    expect(verifyDossier(w, pin())).toMatchObject({ verdict: "valid" });
    expect(detailOf(w, "signatures")).toMatch(/not approved yet/);
    expect(detailOf(w, "signatures")).not.toMatch(/policy/);
    expect(detailOf(w, "approval stands")).toBe("");

    const { own, id, sha, read } = pendingLedger();
    decide(own, { proposalId: id, decision: "REJECTED", typedPrefix: sha.slice(0, 8), approver: "max", method: "web" }, now);
    const no = read();
    expect(no.payment.status).toBe("REJECTED");
    expect(notOk(no)).toEqual([]);
    expect(detailOf(no, "signatures")).toMatch(/rejected/);

    const db3 = withTestDefaults(openDb(":memory:"));
    expect(setSystemDefaultAloneLimit(db3, "500.00", now, TRIAL_DEFAULT_LABEL)).toBe(true);
    const small = pendingLedger(db3);
    expect(approveWithinLimit(db3, { proposalId: small.id, limit: { currency: "EUR", amount: "500.00" }, rule: "within the EUR 500.00 limit", agent: "payer" }, now)).toEqual({ ok: true });
    const alone = small.read();
    expect(alone.approvals[0]!.method).toBe("policy");
    expect(notOk(alone)).toEqual([]);
    expect(detailOf(alone, "signatures")).toMatch(/CFO's policy/);
    expect(detailOf(alone, "approval stands")).toMatch(/policy/);
    expect(detailOf(dossier, "approval stands")).toMatch(/passkey/);
    for (const x of [waiting.own, own, db3]) x.close();
  });
});

describe("a passkey written into the ledger signs nothing in a dossier (the enrolment seal)", () => {
  const KEY = "test-seal-key-0123456789abcdef-0123456789";
  afterEach(() => useEnrolmentSealKey(undefined));

  it("its genuine signature, its approval and its audit row are NOT VALID under the company's own signature; the CFO's sealed key is VALID", () => {
    useEnrolmentSealKey(KEY);
    const { own, id, sha, read } = pendingLedger();
    forgePasskeyApproval(own, id, sha);
    const d = read();
    expect(d.company_signature).toMatchObject({ signed: true });
    expect(faults(d)).toEqual(["approval stands"]);
    expect(detailOf(d, "signature 1")).toMatch(/signed these terms/); // the signature itself is good: only the key is nobody's
    expect(detailOf(d, "approval stands")).toMatch(/not enrolled through the enrolment ceremony/);
    const honest = pendingLedger();
    approveSigned(honest.own, honest.id, now, "max");
    expect(notOk(honest.read())).toEqual([]);
    own.close(); honest.own.close();
  });

  it("npm run dossier loads the runner's seal key itself, and makes no dossier of a ledger with passkeys without it", () => {
    const keys = join(fx.dir, "keys"), file = join(keys, SEAL_KEY_FILE);
    mkdirSync(keys);
    writeFileSync(file, `${KEY}\n`, { mode: 0o600 });
    useEnrolmentSealKey(KEY);
    const ledger = (name: string, approve: (l: ReturnType<typeof pendingLedger>) => void) => {
      const path = join(fx.dir, `${name}.sqlite`);
      const l = pendingLedger(openDb(path));
      approve(l);
      l.own.close();
      const stem = join(fx.dir, name);
      return { id: l.id, stem, run: (env: NodeJS.ProcessEnv = {}) => cli([l.id, "--out", stem], { KIT11_DB: path, KIT11_KEYS_DIR: keys, [SEAL_KEY_ENV]: "", ...env }) };
    };
    const forged = ledger("forged", (l) => forgePasskeyApproval(l.own, l.id, l.sha));
    const honest = ledger("honest", (l) => { approveSigned(l.own, l.id, now, "max"); });
    const made = (stem: string) => JSON.parse(readFileSync(`${stem}.json`, "utf8")) as PaymentDossier;
    const f = forged.run();
    expect(f.code, f.out).toBe(0);
    expect(f.out).toMatch(/signature does not stand: .*enrolment seal/);
    expect(made(forged.stem).company_signature).toMatchObject({ signed: true });
    expect(faults(made(forged.stem))).toEqual(["approval stands"]);
    const h = honest.run();
    expect(h.code, h.out).toBe(0);
    expect(notOk(made(honest.stem))).toEqual([]);
    // Another computer, without the key: it cannot tell a key the CFO enrolled from a planted one, so it says so and writes nothing.
    const elsewhere = join(fx.dir, "no-keys");
    mkdirSync(elsewhere);
    const none = ledger("none", (l) => forgePasskeyApproval(l.own, l.id, l.sha));
    const n = none.run({ KIT11_KEYS_DIR: elsewhere });
    expect(n.code, n.out).toBe(1);
    expect(n.out).toMatch(/enrolment seal key/);
    expect(existsSync(`${none.stem}.json`)).toBe(false);
    expect(existsSync(join(elsewhere, SEAL_KEY_FILE))).toBe(false); // and it makes no key of its own
  }, 240_000);
});

describe("how many people an approval needed is read from the rules in force when it was approved", () => {
  const FOUR = "approval.four_eyes_eur";
  const later = (n: number) => new Date(now.getTime() + n * 1000);
  const set = (own: DB, key: string, value: string, at: Date) =>
    own.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, at.toISOString());
  const status = (own: DB, id: string, s: string) => own.prepare("UPDATE proposals SET status = ? WHERE proposal_id = ?").run(s, id);
  /** Another payment filed, so the policy as it stands gets its own version. */
  const file = (own: DB, amount: string, at: Date) => {
    const id = nextProposalId(own);
    createProposal(own, { terms: { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: later(3600).toISOString(), amount, currency: "EUR", vendor: "Bergtex Textil GmbH", invoice_no: `BTX-${id}` } as Terms, createdBy: "treasury" }, at);
    return id;
  };

  it("a payment paid on one signature stays VALID when four eyes is set afterwards; the execution guard stays as strict as it is", () => {
    const { own, id, read } = pendingLedger();
    approveSigned(own, id, now, "max");
    set(own, FOUR, "100.00", later(1));
    file(own, "50.00", later(2));
    for (const s of ["EXECUTING", "EXECUTED"]) {
      status(own, id, s);
      expect(notOk(read())).toEqual([]);
      expect(approvalSignatureRefusal(own, id)).toMatch(/2 different people, and 1 verifies/);
    }
    // Nothing has run yet: today's rule holds, as it will when it is paid.
    status(own, id, "APPROVED");
    expect(faults(read())).toEqual(["approval stands"]);
    own.close();
  });

  it("a payment that needed two people when it was approved is NOT VALID on one signature, whatever the policy says now", () => {
    const own = openDb(":memory:");
    file(own, "50.00", now); // the policy's first version: no four eyes
    set(own, FOUR, "100.00", now);
    const { id, sha, read } = pendingLedger(own);
    expect(approveSigned(own, id, now, "max")).toBe("PENDING_APPROVAL"); // one of two
    forgeApproval(own, id, sha, "passkey");
    const version = (own.prepare("SELECT MAX(version) AS v FROM policy_versions").get() as { v: number }).v;
    const name = (v: number | null) => own.prepare("UPDATE approvals SET policy_version = ? WHERE proposal_id = ?").run(v, id);
    name(version);
    status(own, id, "EXECUTED");
    forgeRow(own, id, "proposal.approved", { terms_sha256: sha, policy_version: version });
    expect(faults(read())).toEqual(["approval stands"]);
    set(own, FOUR, "", later(1));
    expect(faults(read())).toEqual(["approval stands"]);
    expect(detailOf(read(), "approval stands")).toMatch(/2 different people, and 1 verifies/);
    // The looser version before it named on the approval, or that version's rules rewritten: the audit log says otherwise,
    // so the record of then is not used and today's policy decides.
    set(own, FOUR, "100.00", later(2));
    name(version - 1);
    expect(faults(read())).toEqual(["approval stands"]);
    name(version);
    const loose = own.prepare("SELECT sha256, values_json FROM policy_versions WHERE version = ?").get(version - 1) as { sha256: string; values_json: string };
    own.prepare("UPDATE policy_versions SET sha256 = ?, values_json = ? WHERE version = ?").run(loose.sha256, loose.values_json, version);
    expect(faults(read())).toEqual(["approval stands"]);
    own.close();
  });

  it("what the payee is usually paid is read as it was then: small payments paid afterwards change nothing", () => {
    const { own, id, read } = pendingLedger();
    approveSigned(own, id, now, "max");
    status(own, id, "EXECUTED");
    for (let i = 1; i <= 4; i++) {
      const small = file(own, "10.00", later(i));
      approveSigned(own, small, later(i), "max");
      status(own, small, "EXECUTED");
      audit(own, "system", "proposal.executed", small, {}, later(i));
    }
    // Once it ran, the guard's own check too no longer weighs what was paid since (src/policy/usualAmount.ts `ran`).
    expect(approvalSignatureRefusal(own, id)).toBeNull();
    expect(notOk(read())).toEqual([]);
    own.close();
  });

  it("a payment code paid within a limit one person signed stays VALID when loosening the policy needs two people afterwards", () => {
    const own = openDb(":memory:");
    testPasskey(own, "max", now);
    const change = proposePolicyChange(own, { changes: [{ key: "ap.alone_eur", to: "500.00" }], reason: "small bills" }, "human", now).proposal_id;
    approveSigned(own, change, now, "max");
    executePolicyChange(own, change, later(1));
    const { id, read } = pendingLedger(own);
    expect(approveWithinLimit(own, { proposalId: id, limit: { currency: "EUR", amount: "500.00" }, rule: "within the EUR 500.00 limit", agent: "payer" }, later(2))).toEqual({ ok: true });
    set(own, "approval.policy_sod_eur", "100.00", later(3));
    expect(approvalSignatureRefusal(own, id)).toMatch(/limit to pay alone it stood on is not signed/);
    status(own, id, "EXECUTED");
    expect(approvalSignatureRefusal(own, id)).toMatch(/limit to pay alone it stood on is not signed/);
    expect(notOk(read())).toEqual([]);
    own.close();
  });

  it("a payment signed before the company's first post-quantum key stays VALID; one signed after it without that key does not", () => {
    const { own, id, read } = pendingLedger();
    ensurePqLegTables(own);
    approveSigned(own, id, now, "max");
    status(own, id, "EXECUTED");
    audit(own, "human", "pq_leg.enrolled", "leg-1", { partner: testPasskey(own, "max", now).credentialId, requirement: "on" }, later(1));
    expect(approvalSignatureRefusal(own, id)).toMatch(/post-quantum/);
    expect(notOk(read())).toEqual([]);
    const after = file(own, "20.00", later(2));
    approveSigned(own, after, later(2), "max");
    status(own, after, "EXECUTED");
    const d = JSON.parse(JSON.stringify(paymentDossier(own, after))) as PaymentDossier;
    expect(faults(d)).toEqual(["approval stands"]);
    expect(detailOf(d, "approval stands")).toMatch(/post-quantum/);
    own.close();
  });
});

describe("whether an approval needed the post-quantum key is read from the rules in force when it was approved", () => {
  const C = { origin: TEST_ORIGIN, rpId: TEST_RP };
  const later = (n: number) => new Date(now.getTime() + n * 1000);
  /** A new company (hybrid approvals on from its first post-quantum key) whose CFO's passkey has one bound. */
  async function company() {
    const own = openDb(":memory:");
    const hw = testPasskey(own, "max", now);
    const leg = new SoftLeg(-49), pin = new SoftLeg(-49, { uv: "pin" });
    // One post-quantum key that says how it was unlocked: the same credential, by PRF or by PIN.
    Object.assign(pin, { seed: leg.seed, credentialId: leg.credentialId, id: leg.id, publicKey: leg.publicKey, spkiSha256: leg.spkiSha256 });
    const w = startPqLeg(own, { partner: hw.credentialId, ...C }, now);
    const credential = await leg.register({ challenge: w.challenge, ...C });
    const ch = challengeFor(pqBindHash(hw.credentialId, leg.id, leg.spkiSha256));
    expect(await finishPqLeg(own, { partner: hw.credentialId, credential, partner_binding: hw.sign({ challenge: ch, ...C, counter: 1 }), pq_binding: await leg.sign({ challenge: ch, ...C }) }, now)).toMatchObject({ ok: true });
    let tick = 0;
    /** The post-quantum key's signature over a proposal's exact terms, stored as the engine stores it. */
    const signPq = async (id: string, by: SoftLeg) => {
      const { terms_sha256: sha } = own.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as { terms_sha256: string };
      // One device, however it was unlocked: its count goes on.
      Object.assign(by, { count: Math.max(...[leg, pin].map((x) => (x as unknown as { count: number }).count)) });
      recordPqAssertion(own, { proposalId: id, termsSha256: sha, leg: legById(own, leg.id)!, pq: await by.sign({ challenge: challengeFor(sha), ...C }), counter: (by as unknown as { count: number }).count }, later(tick));
    };
    /** The CFO's signed policy change, with both keys, run. */
    const change = async (key: string, to: string) => {
      const id = proposePolicyChange(own, { changes: [{ key, to }], reason: "the CFO's choice" }, "human", later(++tick)).proposal_id;
      approveSigned(own, id, later(++tick), "max");
      await signPq(id, leg);
      executePolicyChange(own, id, later(++tick));
      return id;
    };
    /** A payment signed with the passkey (and `by`), and paid. */
    const paid = async (by: SoftLeg | null) => {
      const id = nextProposalId(own);
      createProposal(own, { terms: { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: later(3600).toISOString(), amount: "120.00", currency: "EUR", vendor: "Bergtex Textil GmbH", invoice_no: `BTX-${id}` } as Terms, createdBy: "treasury" }, later(++tick));
      approveSigned(own, id, later(++tick), "max");
      if (by) await signPq(id, by);
      own.prepare("UPDATE proposals SET status = 'EXECUTED' WHERE proposal_id = ?").run(id);
      return id;
    };
    /** The checks of its dossier that fail (the company's key signs it), and what today's rules, the guard's, say. */
    const judged = (id: string) => { writeCheckpoint(own); const d = JSON.parse(JSON.stringify(paymentDossier(own, id))) as PaymentDossier; return { failed: notOk(d).map((c) => c.check), why: detailOf(d, "approval stands"), today: approvalSignatureRefusal(own, id) }; };
    return { own, leg, pin, change, paid, judged };
  }

  it("signed with the passkey alone while the CFO had switched the requirement off: VALID, also once it is on again; the guard asks today's rule", async () => {
    const c = await company();
    await c.change(PQ_REQUIRED_KEY, "off");
    const id = await c.paid(null);
    expect(c.judged(id)).toMatchObject({ failed: [], today: null });
    await c.change(PQ_REQUIRED_KEY, "on");
    expect(c.judged(id)).toMatchObject({ failed: [], today: expect.stringMatching(/post-quantum/) as string });
    // One signed after that, without the key, is refused by both.
    expect(c.judged(await c.paid(null))).toMatchObject({ failed: ["approval stands"], today: expect.stringMatching(/post-quantum/) as string });
    c.own.close();
  }, 60_000);

  it("signed with the passkey alone while the requirement was on: NOT VALID, also once the CFO switches it off", async () => {
    const c = await company();
    const id = await c.paid(null), both = await c.paid(c.leg);
    expect(c.judged(both).failed).toEqual([]);
    expect(c.judged(id).failed).toEqual(["approval stands"]);
    await c.change(PQ_REQUIRED_KEY, "off");
    expect(c.judged(id)).toMatchObject({ failed: ["approval stands"], why: expect.stringMatching(/post-quantum/) as string, today: null });
    expect(c.judged(both).failed).toEqual([]);
    c.own.close();
  }, 60_000);

  it("a post-quantum key unlocked with a PIN counts when the CFO allowed that at the approval, whatever is set later", async () => {
    const c = await company();
    const early = await c.paid(c.pin);
    expect(c.judged(early)).toMatchObject({ failed: ["approval stands"], why: expect.stringMatching(/unlocked with a PIN/) as string });
    await c.change(PQ_PIN_FALLBACK_KEY, "on");
    const id = await c.paid(c.pin);
    expect(c.judged(id)).toMatchObject({ failed: [], today: null });
    expect(c.judged(early)).toMatchObject({ failed: ["approval stands"], today: null });
    await c.change(PQ_PIN_FALLBACK_KEY, "off");
    expect(c.judged(id)).toMatchObject({ failed: [], today: expect.stringMatching(/unlocked with a PIN/) as string });
    c.own.close();
  }, 60_000);

  it("only a change the CFO signed, where it ran, loosens what was asked then: not a setting, a row or an old change written again", async () => {
    const c = await company();
    const looser = (key: string, to: string, change: string) => {
      c.own.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, to, now.toISOString());
      forgeRow(c.own, key, "policy.changed", { key, to, proposal_id: change });
    };
    looser(PQ_REQUIRED_KEY, "off", "P-9999");
    expect(c.judged(await c.paid(null)).failed).toEqual(["approval stands"]);
    looser(PQ_PIN_FALLBACK_KEY, "on", "P-9999");
    expect(c.judged(await c.paid(c.pin)).failed).toEqual(["approval stands"]);
    // The CFO's own changes of before, since taken back, written into the log a second time.
    c.own.prepare("UPDATE settings SET value = 'on' WHERE key = ?").run(PQ_REQUIRED_KEY);
    const off = await c.change(PQ_REQUIRED_KEY, "off");
    await c.change(PQ_REQUIRED_KEY, "on");
    looser(PQ_REQUIRED_KEY, "off", off);
    expect(c.judged(await c.paid(null)).failed).toEqual(["approval stands"]);
    c.own.close();
  }, 60_000);

  it("the policy version taken off a paid approval, or its rules rewritten: NOT VALID, whatever today's policy says; put back, it is judged as before", async () => {
    const c = await company();
    const alone = await c.paid(null), both = await c.paid(c.leg);
    const { policy_version: v } = c.own.prepare("SELECT policy_version FROM approvals WHERE proposal_id = ?").get(alone) as { policy_version: number };
    const { values_json: rules } = c.own.prepare("SELECT values_json FROM policy_versions WHERE version = ?").get(v) as { values_json: string };
    const name = (n: number | null) => c.own.prepare("UPDATE approvals SET policy_version = ? WHERE proposal_id IN (?, ?)").run(n, alone, both);
    const rewrite = (json: string) => c.own.prepare("UPDATE policy_versions SET values_json = ? WHERE version = ?").run(json, v);
    const unknown = { failed: ["approval stands"], why: expect.stringMatching(/rules it was approved under cannot be established/) as string };
    // The CFO switched the requirement off since, honestly: today's looser rule must not decide about a payment of before.
    const off = await c.change(PQ_REQUIRED_KEY, "off");
    expect(c.judged(alone)).toMatchObject({ failed: ["approval stands"], today: null });
    name(null);
    expect(c.judged(alone)).toMatchObject({ ...unknown, today: null });
    expect(c.judged(both)).toMatchObject({ ...unknown, today: null });
    name(v);
    rewrite(JSON.stringify({ ...JSON.parse(rules) as Record<string, string>, [PQ_REQUIRED_KEY]: "off" }));
    expect(c.judged(alone)).toMatchObject(unknown);
    rewrite(rules);
    expect(c.judged(alone)).toMatchObject({ failed: ["approval stands"], why: expect.stringMatching(/post-quantum/) as string });
    expect(c.judged(both).failed).toEqual([]);
    // Switched on again, and the old change written into the log a second time with the settings row beside it.
    await c.change(PQ_REQUIRED_KEY, "on");
    forgeRow(c.own, PQ_REQUIRED_KEY, "policy.changed", { key: PQ_REQUIRED_KEY, to: "off", proposal_id: off });
    c.own.prepare("UPDATE settings SET value = 'off' WHERE key = ?").run(PQ_REQUIRED_KEY);
    name(null);
    expect(c.judged(alone)).toMatchObject({ ...unknown, today: expect.stringMatching(/post-quantum/) as string });
    c.own.close();
  }, 60_000);

  it("an approval from before policy versions were kept is judged by today's policy; one that only says so is not", async () => {
    const { own, id, read } = pendingLedger();
    approveSigned(own, id, now, "max");
    own.prepare("UPDATE proposals SET status = 'EXECUTED' WHERE proposal_id = ?").run(id);
    expect(notOk(read())).toEqual([]);
    own.prepare("UPDATE approvals SET policy_version = NULL").run();
    expect(faults(read())).toEqual(["approval stands"]);
    // An old ledger, as it was: no version on the approval, none in its audit row, none recorded before it.
    const old = openDb(":memory:");
    const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: "P-0001", expires_at: later(3600).toISOString(), amount: "120.00", currency: "EUR", vendor: "Bergtex Textil GmbH", invoice_no: "BTX-2026-31" } as Terms;
    createProposal(old, { terms, createdBy: "treasury" }, now);
    approveSigned(old, "P-0001", now, "max");
    old.exec("UPDATE proposals SET status = 'EXECUTED', policy_version = NULL; UPDATE approvals SET policy_version = NULL; DELETE FROM policy_versions;");
    const rows = old.prepare("SELECT actor, event, subject, payload_json FROM audit_log WHERE event <> 'policy.version' ORDER BY seq").all() as { actor: "human" | "system"; event: string; subject: string; payload_json: string }[];
    old.exec("DROP TRIGGER IF EXISTS audit_log_no_update; DROP TRIGGER IF EXISTS audit_log_no_delete; DELETE FROM audit_log;");
    for (const r of rows) {
      const { policy_version: _v, ...payload } = JSON.parse(r.payload_json) as Record<string, string>;
      audit(old, r.actor, r.event, r.subject, payload, now);
    }
    expect(approvalSignatureRefusal(old, "P-0001", { asApproved: true })).toBeNull();
    old.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('approval.four_eyes_eur', '100.00', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(now.toISOString());
    expect(approvalSignatureRefusal(old, "P-0001", { asApproved: true })).toMatch(/2 different people, and 1 verifies/);
    own.close(); old.close();
  }, 60_000);
});

describe("a dossier read while the runner writes to the same ledger", () => {
  it("shows one moment: the checkpoint never counts more rows than the chain beside it", () => {
    const file = join(fx.dir, "busy.sqlite");
    const { own: reader, id } = pendingLedger(openDb(file));
    const runner = openDb(file);
    runner.pragma("busy_timeout = 0");
    let text = "", armed = false, inside = false, wrote = 0, locked = 0;
    // The runner pays between any two steps of the read: a money row and its checkpoint, at every look at the checkpoints.
    const store = { id: "test:busy", path: null, append: (t: string) => { text += t; }, read: () => {
      if (armed && !inside) {
        inside = true;
        try { audit(runner, "system", "transfer.created", "another payment", { n: wrote }, now); wrote += 1; } catch (e) {
          if ((e as { code?: string }).code !== "SQLITE_BUSY") throw e;
          locked += 1;
        } finally { inside = false; }
      }
      return text;
    } };
    for (const h of [reader, runner]) useHostedCheckpoints(h, { signer: signerOf(fx.key.key), store });
    expect(writeCheckpoint(runner, { init: true, acceptTail: true })).toMatchObject({ ok: true });
    armed = true;
    const d = JSON.parse(JSON.stringify(paymentDossier(reader, id))) as PaymentDossier;
    const unsignedRead = readDossier(reader, id)!;
    armed = false;
    expect(wrote + locked).toBeGreaterThan(0);
    for (const x of [d, unsignedRead]) {
      expect(x.audit.chain.ok && x.audit.chain.rows).toBeGreaterThanOrEqual(x.audit.checkpoint!.entries);
      expect(x.audit.checkpoint).toMatchObject({ signature_valid: true, matches_ledger: true });
    }
    expect(d.company_signature).toMatchObject({ signed: true });
    expect(notOk(d)).toEqual([]);
    // The runner is not held up afterwards.
    audit(runner, "system", "transfer.created", "another payment", { after: true }, now);
    reader.close(); runner.close();
  });
});

describe("the company's signature on the dossier it makes", () => {
  it("is by the audit checkpoint key, over the whole dossier, and never carries a private key", () => {
    expect(dossier.company_signature).toMatchObject({ signed: true, public_key: fx.key.publicKey, key_id: keyIdOf(fx.key.publicKey) });
    const s = signerOf(fx.key.key), text = JSON.stringify(dossier);
    expect(text).not.toContain((fx.key.key.export({ format: "jwk" }) as { d: string }).d);
    expect(text).not.toContain(Buffer.from(s.pq!.secretKey).toString("base64url").slice(0, 60));
    expect(text).not.toMatch(/PRIVATE KEY|secretKey/);
  });

  it("is missing in plain words without a key, with a broken one, and over a ledger that fails its own checkpoint", async () => {
    const without = async (reason: RegExp) => {
      const d = paymentDossier(db, proposalId)!;
      expect(d.company_signature).toMatchObject({ signed: false, reason: expect.stringMatching(reason) as string });
      expect(JSON.stringify(d.company_signature)).not.toContain("SECRET_NAME");
      expect(verifyDossier(d, pin()).ok).toBe(false);
      expect((await dossierPdf(d)).subarray(0, 5).toString("latin1")).toBe("%PDF-");
    };
    const key = signerOf(fx.key.key);
    useHostedCheckpoints(db, { signer: null });
    await without(/no audit checkpoint key is set/);
    useHostedCheckpoints(db, { signer: null, error: "SECRET_NAME is not a checkpoint secret" });
    await without(/cannot be used now/);
    // The ledger's checkpoints replaced by one over another head: a rewritten ledger must not get the company's name on its paper.
    const last = db.prepare("SELECT MAX(seq) AS n FROM audit_log").get() as { n: number };
    const line = JSON.stringify(signCheckpoint({ v: "purser.checkpoint/v1", n: 1, entries: last.n, head: "c".repeat(64), ts: dossier.made_at, key_id: key.keyId, public_key: key.publicKey, prev: "0".repeat(64) }, key.key, key.pq));
    useHostedCheckpoints(db, { signer: key, store: { id: "test:rewritten", path: null, read: () => `${line}\n`, append: () => undefined } });
    await without(/does not match its latest signed audit checkpoint/);
    // And signed under a hosted company's own key, as Purser Cloud's engine sets it up.
    let kept = "";
    useHostedCheckpoints(db, { signer: key, store: { id: "test:hosted", path: null, read: () => kept, append: (t) => { kept += t; } } });
    expect(writeCheckpoint(db, { init: true, acceptTail: true })).toMatchObject({ ok: true });
    expect(verifyDossier(JSON.parse(JSON.stringify(paymentDossier(db, proposalId))), pin()).verdict).toBe("valid");
  });
});

describe("the dossier as a PDF", () => {
  it("is a PDF a person reads, made from the dossier alone", async () => {
    const pdf = await dossierPdf(dossier);
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(2000);
  });
});
