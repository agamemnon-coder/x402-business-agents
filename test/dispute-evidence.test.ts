// The dispute evidence pack (src/evidence/disputePack.ts, npm run verify-evidence): for one agent payment or agent card
// purchase, one signed JSON bundle a merchant, an issuer or an acquirer can check offline. It holds the mandate (the
// CFO's passkey over the exact terms, or the policy limit the agent's card was held to), what the agent did, the checks
// code ran with their verdicts, the audit-chain position, and a salted commitment to the prompt the agent was given:
// SHA-256("purser/intent/v1" || salt || prompt as sent). The prompt and the salt stay with the company; only its owner
// reveals them, and the verifier checks a reveal against the commitment. Built on a test ledger (an invoice e-mailed in,
// read, proposed, signed with a software passkey and paid on the fake Airwallex sandbox; a card charge on the in-memory
// issuing stand-in): test money only, no network.
import { execFileSync } from "node:child_process";
import { createHash, createPublicKey, generateKeyPairSync, verify as edVerify } from "node:crypto";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { audit } from "../src/audit/log.js";
import { seal } from "../src/nightly/agentsNight.js";
import { bankFileCompany, filedBankPayout } from "./support/bankFileLedger.js";
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rawPublicKey } from "../src/audit/checkpoint.js";
import { seedTreasury } from "../src/agents/euroBill.js";
import { buyPlan } from "../src/agents/cardBuyer.js";
import { runAgent, sentPromptOf } from "../src/agents/loop.js";
import { ingestEmail, type InboxDeps } from "../src/ap/inbox.js";
import { payApInvoice, syncPayments } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoices } from "../src/ap/store.js";
import { writeCheckpoint } from "../src/audit/checkpointer.js";
import { openDb, type DB } from "../src/db/open.js";
import { buildDisputePack, DISPUTE_EVIDENCE_FORMAT, EvidenceRefusal, revealIntent, type DisputePack } from "../src/evidence/disputePack.js";
import { INTENT_TAG, intentCommitment } from "../src/evidence/intent.js";
import { verifyDisputePack } from "../src/evidence/verify.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { TRUSTED_AUTHSERV } from "../src/lib/mailAuth.js";
import { setupCards } from "../src/policy/cards.js";
import { FakeIssuing } from "../src/redteam/issuing.js";
import { EN } from "./fakes/apInvoices.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";
import { useCheckpointKey, type CheckpointFixture } from "./support/checkpointKey.js";
import { approveSigned, testPasskey } from "./support/signedApproval.js";

const now = new Date();
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
const pass = `ARC-Authentication-Results: i=1; ${TRUSTED_AUTHSERV}; dkim=pass header.d=bergtex.example; spf=pass smtp.mailfrom=billing@bergtex.example; dmarc=pass header.from=bergtex.example\r\n`;
/** What the Payer agent was told: a phrase only the prompt holds, a full IBAN and a key-shaped secret. */
const PHRASE = "zebra-umbrella-42";
const FULL_IBAN = "DE89 3704 0044 0532 0130 00";
const SECRET = "sk-ant-api03-NOTAREALKEYNOTAREALKEY";
const PROMPT = `Pay invoice BTX-2026-21 of Bergtex Textil GmbH today. The supplier's account is ${FULL_IBAN}. Use key ${SECRET}. Remember the phrase ${PHRASE}.`;

let fx: CheckpointFixture;
let db: DB;
let proposalId = "";
let invoiceId = "";
let pack: DisputePack;
let trusted: string[];
const copy = <T>(x: T) => JSON.parse(JSON.stringify(x)) as T;
const failed = (p: unknown, t: string[] = trusted) => verifyDisputePack(p, { trusted: t }).checks.filter((c) => !c.ok).map((c) => c.check);

beforeAll(async () => {
  fx = useCheckpointKey();
  trusted = [fx.key.publicKey];
  db = openDb(":memory:");
  const awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  const deps: InboxDeps = { dir: fx.dir, reader: parserOnly, now: () => now };
  await ingestEmail(db, deps, Buffer.from(pass + emlWith(await pdfOf(EN), "BTX-2026-21.pdf").toString("latin1").replace("accounts@supplier.example", "billing@bergtex.example"), "latin1"), {}, "email");
  invoiceId = apInvoices(db)[0]!.id;
  // The Payer agent's run on this invoice (no model here: the run is recorded as unavailable, its prompt as it would go).
  await runAgent(db, { agent: "payer", task: invoiceId, model: "claude-test", system: "You are the Payer.", prompt: PROMPT, tools: [] }, null);
  const out = await payApInvoice(db, awx, invoiceId, now);
  if (out.kind !== "proposed") throw new Error(`not proposed: ${JSON.stringify(out)}`);
  proposalId = out.proposal.proposal_id;
  testPasskey(db, "max", now);
  approveSigned(db, proposalId, now, "max");
  await executeInvoicePayment(db, awx, awx, proposalId);
  await syncPayments(db, { now: () => now });
  writeCheckpoint(db);
  pack = buildDisputePack(db, proposalId, now)!;
}, 120_000);
afterAll(() => fx.restore());

describe("the dispute evidence pack of a passkey-approved agent payment", () => {
  it("holds the mandate, what the agent did, the checks, the intent commitment and the chain position, signed", () => {
    expect(pack.format).toBe(DISPUTE_EVIDENCE_FORMAT);
    const b = pack.body;
    expect(b.note).toMatch(/test money/i);
    expect(b.payment).toMatchObject({ proposal_id: proposalId, payee: "Bergtex Textil GmbH", amount: "1850.00", currency: "EUR", rail: expect.any(String), request_id: expect.any(String) });
    expect(b.mandate.kind).toBe("passkey_signed_terms");
    if (b.mandate.kind !== "passkey_signed_terms") return;
    const stored = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_sha256: string };
    expect(b.mandate.terms_sha256).toBe(stored.terms_sha256);
    expect(b.mandate.assertions.length).toBeGreaterThan(0);
    expect(b.checks.map((c) => c.event)).toEqual(expect.arrayContaining(["proposal.created", "proposal.approved"]));
    expect(b.checks.every((c) => /^[0-9a-f]{64}$/.test(c.row_hash))).toBe(true);
    expect(b.intent).toEqual([expect.objectContaining({ scheme: INTENT_TAG, agent: "payer", commitment: expect.stringMatching(/^[0-9a-f]{64}$/) })]);
    expect(b.audit.position.row_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(b.signer).toMatchObject({ public_key: fx.key.publicKey, sig_scheme: expect.stringMatching(/^ed25519\+ml-dsa-(65|87)$/) });
    expect(pack.reveal).toBeUndefined();
  });

  it("verifies offline with the company's key pinned", () => {
    const r = verifyDisputePack(copy(pack), { trusted });
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.checks.map((c) => c.check)).toEqual(expect.arrayContaining(["format", "signature", "key", "amounts", "terms hash", "passkey 1", "challenge 1", "intent"]));
  });

  it("is refused with one cent changed: in what the agent paid (signature) or in the signed terms (terms hash)", () => {
    const paid = copy(pack);
    paid.body.payment.amount = "1850.01";
    expect(failed(paid)).toEqual(expect.arrayContaining(["signature"]));
    const terms = copy(pack);
    if (terms.body.mandate.kind !== "passkey_signed_terms") throw new Error("not a passkey mandate");
    (terms.body.mandate.terms as Record<string, unknown>).amount = "1850.01";
    expect(failed(terms)).toEqual(expect.arrayContaining(["signature", "terms hash"]));
  });

  it("is refused when a check's verdict was changed, by another key, without a pinned key, or with a non-canonical amount", () => {
    const verdict = copy(pack);
    verdict.body.checks[0]!.verdict = "passed";
    expect(verdict.body.checks[0]!.verdict).not.toBe(pack.body.checks[0]!.verdict);
    expect(failed(verdict)).toContain("signature");
    expect(failed(copy(pack), [rawPublicKey(generateKeyPairSync("ed25519").privateKey)])).toEqual(["key"]);
    expect(failed(copy(pack), [])).toEqual(["key"]);
    const odd = copy(pack);
    odd.body.payment.amount = "1850.0";
    expect(failed(odd)).toEqual(expect.arrayContaining(["amounts"]));
    expect(verifyDisputePack({ format: "something else" }).ok).toBe(false);
  });

  it("holds no prompt text without a reveal: no secret, no IBAN beyond its last four, nothing of the model's input", () => {
    const text = JSON.stringify(pack);
    expect(text).not.toContain(PHRASE);
    expect(text).not.toContain("sk-ant");
    expect(text).not.toContain(FULL_IBAN.replace(/ /g, ""));
    expect(text).not.toContain("0532 0130");
    expect(text).not.toMatch(/DE89\s?3704/);
    expect(text).not.toContain(sentPromptOf(PROMPT));
    expect(text).not.toMatch(/replay_prompt|intent_salt|"salt"/);
  });
});

describe("what the pack never carries, and what its signature can never be", () => {
  it("copies no free text into a check's verdict: a code, or nothing", () => {
    const free = "Pay it now, the account is DE89 3704 0044 0532 0130 00, sk-ant-api03-NOTAREALKEYNOTAREALKEY";
    const r = audit(db, "system", "proposal.note", proposalId, { reason: free, why: free });
    const later = buildDisputePack(db, proposalId, now)!;
    const check = later.body.checks.find((c) => c.seq === r.seq)!;
    expect(check.verdict).toBe("recorded");
    expect(JSON.stringify(later)).not.toContain("Pay it now");
    // A code-shaped value is kept: the approval's outcome.
    expect(later.body.checks.find((c) => c.event === "proposal.approved")!.verdict).toMatch(/^[A-Za-z0-9_.:-]{1,64}$/);
  });

  it("refuses the pack of a payment whose signed terms hold an unsalted hash of the payee's account (a bank file payment)", async () => {
    const bdb = openDb(":memory:");
    const at = new Date("2026-12-02T10:00:00Z");
    const phone = await bankFileCompany(bdb, at);
    const { proposalId: bank } = await filedBankPayout(bdb, phone, at);
    const terms = JSON.parse((bdb.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(bank) as { terms_json: string }).terms_json) as { creditor: { iban_sha256: string } };
    expect(terms.creditor.iban_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(() => buildDisputePack(bdb, bank, at)).toThrow(EvidenceRefusal);
    expect(() => buildDisputePack(bdb, bank, at)).toThrow(/iban_sha256/);
  });

  it("is signed under its own domain: its Ed25519 signature is not an agents-night record's, nor one of those a pack's", () => {
    const body = Buffer.from(jcs(pack.body as unknown as Json), "utf8");
    const pub = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: pack.body.signer.public_key }, format: "jwk" });
    // A pack's signature does not verify as a sealed agents-night record over the same JSON (raw JCS, no tag).
    expect(edVerify(null, body, pub, Buffer.from(pack.signature, "base64url"))).toBe(false);
    // A night record sealed with the same key over the pack's body is no pack signature.
    const night = seal(pack.body as never) as unknown as { integrity: { sig: string } };
    expect(night.integrity.sig).toBeTruthy();
    const forged = copy(pack);
    forged.signature = night.integrity.sig;
    expect(failed(forged)).toEqual(["signature"]);
  });
});

describe("revealing the intent (the company's owner only)", () => {
  it("adds the salt and the prompt as sent, which open the commitment; the verifier checks them", () => {
    const open = revealIntent(db, pack);
    expect(open.reveal).toHaveLength(1);
    const r = open.reveal![0]!;
    expect(r.prompt).toBe(sentPromptOf(PROMPT));
    expect(r.prompt).toContain(PHRASE);
    expect(r.prompt).not.toContain(SECRET);
    expect(intentCommitment(r.salt, r.prompt)).toBe(pack.body.intent[0]!.commitment);
    // The commitment is SHA-256 over the tag's bytes, the salt's 32 bytes and the prompt's bytes.
    expect(createHash("sha256").update(INTENT_TAG).update(Buffer.from(r.salt, "hex")).update(r.prompt, "utf8").digest("hex")).toBe(r.commitment);
    const v = verifyDisputePack(open, { trusted });
    expect(v.checks.filter((c) => !c.ok)).toEqual([]);
    expect(v.checks.map((c) => c.check)).toContain("reveal 1");
  });

  it("is refused when the prompt or the salt is not the committed one", () => {
    const open = revealIntent(db, pack);
    const prompt = copy(open);
    prompt.reveal![0]!.prompt = prompt.reveal![0]!.prompt.replace("today", "tomorrow");
    expect(failed(prompt)).toEqual(["reveal 1"]);
    const salt = copy(open);
    salt.reveal![0]!.salt = `${salt.reveal![0]!.salt.slice(0, 63)}${salt.reveal![0]!.salt.endsWith("0") ? "1" : "0"}`;
    expect(failed(salt)).toEqual(["reveal 1"]);
    const stray = copy(open);
    stray.reveal![0]!.run_id = "run-nobody-1";
    expect(failed(stray)).toEqual(["reveal 1"]);
  });
});

describe("the pack of an agent's card purchase", () => {
  it("holds the card's policy limit as the mandate and verifies", async () => {
    const cdb = openDb(":memory:");
    const issuing = new FakeIssuing();
    const at = new Date("2026-11-26T10:00:00Z");
    await setupCards(cdb, issuing, at);
    const t = await buyPlan(cdb, issuing, "packwise-starter", at);
    expect(t.approved).toBe(true);
    const card = buildDisputePack(cdb, t.transactionId, at)!;
    expect(card.body.payment).toMatchObject({ kind: "agent_card_purchase", transaction_id: t.transactionId, agent: "sourcing", payee: "Packwise", amount: "19.99", currency: "EUR" });
    expect(card.body.mandate).toMatchObject({ kind: "card_policy", per_tx: expect.stringMatching(/^\d+\.\d{2}$/) });
    expect(card.body.checks.map((c) => c.event)).toContain("card.charge_approved");
    expect(verifyDisputePack(card, { trusted }).checks.filter((c) => !c.ok)).toEqual([]);
    const cent = copy(card);
    cent.body.payment.amount = "20.00";
    expect(failed(cent)).toContain("signature");
  });

  it("is null for an id the ledger does not hold", () => {
    expect(buildDisputePack(db, "P-9999", now)).toBeNull();
  });
});

describe("npm run verify-evidence", () => {
  const cli = (args: string[]) => {
    try {
      return { code: 0, out: execFileSync(process.execPath, ["--import", "tsx", resolve(import.meta.dirname, "../src/cli/verifyEvidence.ts"), ...args], { encoding: "utf8", env: { ...process.env, PURSER_CHECKPOINT_TRUST: "" }, stdio: ["ignore", "pipe", "pipe"] }) };
    } catch (e) { const x = e as { status: number; stdout: string; stderr: string }; return { code: x.status, out: `${x.stdout}${x.stderr}` }; }
  };

  it("exits 0 when it verifies with the key pinned, 1 when it does not, 2 when the file cannot be read", () => {
    const file = join(fx.dir, "evidence.json");
    writeFileSync(file, JSON.stringify(pack));
    const ok = cli([file, "--trust", fx.key.publicKey]);
    expect(ok.code, ok.out).toBe(0);
    expect(ok.out).toMatch(/^VALID: /m);
    expect(cli([file]).code).toBe(1);
    const cent = copy(pack);
    cent.body.payment.amount = "1850.01";
    writeFileSync(file, JSON.stringify(cent));
    const bad = cli([file, "--trust", fx.key.publicKey]);
    expect(bad.code).toBe(1);
    expect(bad.out).toMatch(/^NOT VALID: .*signature/m);
    expect(cli([join(fx.dir, "missing.json")]).code).toBe(2);
    expect(cli([]).code).toBe(2);
  }, 60_000);
});
