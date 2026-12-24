// The per-payment authorisation dossier (src/dossier/, npm run dossier, GET /v1/engine/proposals/{id}/dossier): for an
// auditor or a bank dispute, one payment's whole case from the ledger: the payee and amount, the exact terms and their
// hash, who signed them (the passkey's id and label) and when, the CFO policy in force, the checks that ran and what they
// found, the rail's transfer id and status, the audit rows with the chain head and the signed checkpoint, and how to
// check it offline. Built on a test ledger the demo flow fills (an invoice e-mailed in, read, checked, proposed, signed
// with a software passkey, paid on the fake Airwallex sandbox): test money only. Held to: every figure is the ledger's;
// the dossier verifies offline from its own text; one changed cent, one changed audit row or one changed signature fails.
import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rawPublicKey } from "../src/audit/checkpoint.js";
import { seedTreasury } from "../src/agents/euroBill.js";
import { ingestEmail, type InboxDeps } from "../src/ap/inbox.js";
import { TRUSTED_AUTHSERV } from "../src/lib/mailAuth.js";
import { payApInvoice, syncPayments } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoices } from "../src/ap/store.js";
import { writeCheckpoint } from "../src/audit/checkpointer.js";
import { openDb, type DB } from "../src/db/open.js";
import { DOSSIER_FORMAT, paymentDossier, type PaymentDossier } from "../src/dossier/dossier.js";
import { dossierPdf } from "../src/dossier/pdf.js";
import { verifyDossier } from "../src/dossier/verify.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { EN } from "./fakes/apInvoices.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";
import { useCheckpointKey, type CheckpointFixture } from "./support/checkpointKey.js";
import { approveSigned, testPasskey } from "./support/signedApproval.js";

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
    const r = verifyDossier(JSON.parse(JSON.stringify(dossier)));
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.checks.map((c) => c.check)).toEqual(expect.arrayContaining(["format", "terms hash", "signature 1", "audit rows", "checkpoint"]));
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

describe("npm run dossier -- --verify", () => {
  const cli = (args: string[]) => {
    try {
      return { code: 0, out: execFileSync(process.execPath, ["--import", "tsx", resolve(import.meta.dirname, "../src/cli/dossier.ts"), ...args], { encoding: "utf8", env: { ...process.env, PURSER_CHECKPOINT_TRUST: "" }, stdio: ["ignore", "pipe", "pipe"] }) };
    } catch (e) { const x = e as { status: number; stdout: string; stderr: string }; return { code: x.status, out: `${x.stdout}${x.stderr}` }; }
  };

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
  }, 60_000);
});

describe("the dossier as a PDF", () => {
  it("is a PDF a person reads, made from the dossier alone", async () => {
    const pdf = await dossierPdf(dossier);
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(2000);
  });
});
