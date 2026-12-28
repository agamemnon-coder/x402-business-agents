// The dispute evidence pack (src/evidence/disputePack.ts, npm run verify-evidence): for one agent payment or agent card
// purchase, one signed JSON bundle a merchant, an issuer or an acquirer can check offline. It holds the mandate (the
// CFO's passkey over the exact terms, or the policy limit the agent's card was held to), what the agent did, the checks
// code ran with their verdicts, the audit-chain position, and a salted commitment to the prompt the agent was given:
// SHA-256("purser/intent/v1" || salt || prompt as sent). The prompt and the salt stay with the company; only its owner
// reveals them, and the verifier checks a reveal against the commitment. Built on a test ledger (an invoice e-mailed in,
// read, proposed, signed with a software passkey and paid on the fake Airwallex sandbox; a card charge on the in-memory
// issuing stand-in): test money only, no network.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, createPublicKey, generateKeyPairSync, verify as edVerify } from "node:crypto";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { audit } from "../src/audit/log.js";
import { seal } from "../src/nightly/agentsNight.js";
import { bankFileCompany, filedBankPayout } from "./support/bankFileLedger.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { keyIdOf, rawPublicKey, signCheckpoint } from "../src/audit/checkpoint.js";
import { seedTreasury } from "../src/agents/euroBill.js";
import { buyPlan } from "../src/agents/cardBuyer.js";
import { runAgent, sentPromptOf } from "../src/agents/loop.js";
import { ingestEmail, type InboxDeps } from "../src/ap/inbox.js";
import { payApInvoice, syncPayments } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoices } from "../src/ap/store.js";
import { useHostedCheckpoints, withPq, writeCheckpoint } from "../src/audit/checkpointer.js";
import { openDb, type DB } from "../src/db/open.js";
import { readDossier } from "../src/dossier/dossier.js";
import { buildDisputePack, DISPUTE_EVIDENCE_FORMAT, EvidenceRefusal, revealIntent, type DisputePack } from "../src/evidence/disputePack.js";
import { INTENT_TAG, intentCommitment } from "../src/evidence/intent.js";
import { verifyDisputePack } from "../src/evidence/verify.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { executePolicyChange, proposePolicyChange } from "../src/executors/policyChange.js";
import { TRUSTED_AUTHSERV } from "../src/lib/mailAuth.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { SEAL_KEY_ENV, useEnrolmentSealKey } from "../src/passkey/seal.js";
import { SEAL_KEY_FILE } from "../src/passkey/sealKeyFile.js";
import { SYSTEM_DEFAULT_LABEL, setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { approveWithinLimit, createProposal, nextProposalId } from "../src/policy/approvals.js";
import { setupCards } from "../src/policy/cards.js";
import { FakeIssuing } from "../src/redteam/issuing.js";
import { EN } from "./fakes/apInvoices.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";
import { useCheckpointKey, type CheckpointFixture } from "./support/checkpointKey.js";
import { forger } from "./support/forgedApproval.js";
import { approveSigned, testPasskey } from "./support/signedApproval.js";
import { withTestDefaults } from "./support/testDefaults.js";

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

describe("an approval that does not stand gets no pack in the company's name", () => {
  const KEY = "test-seal-key-0123456789abcdef-0123456789";
  const { plantSignature, forgeApproval, forgePasskeyApproval, forgeRow } = forger(now);
  afterEach(() => useEnrolmentSealKey(undefined));
  /** A ledger with one payment waiting for the CFO, checkpointed by the company's key. */
  const pending = (own = openDb(":memory:")) => {
    const id = nextProposalId(own);
    const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: new Date(now.getTime() + 3_600_000).toISOString(), amount: "120.00", currency: "EUR", vendor: "Bergtex Textil GmbH", invoice_no: "BTX-2026-30" } as Terms;
    const sha = createProposal(own, { terms, createdBy: "treasury" }, now).terms_sha256;
    writeCheckpoint(own);
    return { own, id, sha };
  };
  const refusal = (own: DB, id: string): string => {
    try { return `made: ${buildDisputePack(own, id, now)!.body.mandate.kind}`; } catch (e) { if (!(e instanceof EvidenceRefusal)) throw e; return e.message; }
  };

  it("a passkey planted in the ledger, with its genuine signature and all an approval's rows: no pack; the CFO's sealed key: a pack that verifies", () => {
    useEnrolmentSealKey(KEY);
    const forged = pending();
    forgePasskeyApproval(forged.own, forged.id, forged.sha);
    expect(refusal(forged.own, forged.id)).toMatch(/approval on record .* does not stand: .*not enrolled through the enrolment ceremony/);
    forged.own.prepare("UPDATE proposals SET status = 'EXECUTED'").run();
    expect(refusal(forged.own, forged.id)).toMatch(/does not stand/);
    const honest = pending();
    approveSigned(honest.own, honest.id, now, "max");
    const made = buildDisputePack(honest.own, honest.id, now)!;
    expect(made.body.mandate.kind).toBe("passkey_signed_terms");
    expect(failed(copy(made))).toEqual([]);
    // Someone's own signature written beside the CFO's genuine one is not listed as one.
    const planted = plantSignature(honest.own, honest.id, honest.sha, "anna");
    const two = buildDisputePack(honest.own, honest.id, now)!;
    expect(two.body.mandate).toMatchObject({ assertions: [expect.objectContaining({ credential_id: testPasskey(honest.own, "max", now).credentialId })] });
    expect(JSON.stringify(two)).not.toContain(planted);
    expect(failed(copy(two))).toEqual([]);
    forged.own.close(); honest.own.close();
  });

  it.each(["passkey", "policy"])("an approval row by '%s' with nothing behind it", (method) => {
    const { own, id, sha } = pending();
    expect(refusal(own, id)).toBe("made: none"); // waiting: the pack says that no mandate covers it
    forgeApproval(own, id, sha, method);
    own.prepare("UPDATE proposals SET status = 'EXECUTED' WHERE proposal_id = ?").run(id);
    forgeRow(own, id, "proposal.approved", { terms_sha256: sha });
    expect(refusal(own, id)).toMatch(/does not stand/);
    own.close();
  });

  it("an invoice paid by code within a limit the CFO signed: a policy_limit pack that verifies; none once that limit's own signature is gone", async () => {
    useEnrolmentSealKey(KEY);
    const own = withTestDefaults(openDb(":memory:")), awx = new FakeAirwallex();
    await seedTreasury(own, awx, awx);
    testPasskey(own, "max", now);
    const change = proposePolicyChange(own, { changes: [{ key: "ap.alone_eur", to: "2000.00" }], reason: "small bills" }, "human", now).proposal_id;
    approveSigned(own, change, now, "max");
    executePolicyChange(own, change, now);
    await ingestEmail(own, { dir: fx.dir, reader: parserOnly, now: () => now }, Buffer.from(pass + emlWith(await pdfOf(EN), "BTX-2026-21.pdf").toString("latin1").replace("accounts@supplier.example", "billing@bergtex.example"), "latin1"), {}, "email");
    const out = await payApInvoice(own, awx, apInvoices(own)[0]!.id, now);
    if (out.kind !== "proposed") throw new Error(`not proposed: ${JSON.stringify(out)}`);
    const id = out.proposal.proposal_id;
    expect(approveWithinLimit(own, { proposalId: id, limit: { currency: "EUR", amount: "2000.00" }, rule: "within the EUR 2000.00 limit", agent: "payer" }, now)).toEqual({ ok: true });
    await executeInvoicePayment(own, awx, awx, id);
    expect(own.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id)).toEqual({ status: "EXECUTED" });
    writeCheckpoint(own);
    const made = buildDisputePack(own, id, now)!;
    expect(made.body.payment).toMatchObject({ payee: "Bergtex Textil GmbH", amount: "1850.00", currency: "EUR" });
    expect(made.body.mandate).toMatchObject({ kind: "policy_limit", limit: { currency: "EUR", amount: "2000.00" }, source: expect.stringContaining(`signed by the CFO with the passkey (${change})`) as string });
    expect(failed(copy(made))).toEqual([]);
    expect(verifyDisputePack(copy(made), { trusted }).ok).toBe(true);
    own.prepare("DELETE FROM passkey_assertions WHERE proposal_id = ?").run(change);
    expect(refusal(own, id)).toMatch(/does not stand: .*limit to pay alone it stood on is not signed/);
    own.close();
  }, 60_000);

  it("never calls a limit signed that the CFO did not sign: a copy of an old signed change gives no pack and no valid dossier, and a record that names a signature it does not stand on is not believed", () => {
    const own = withTestDefaults(openDb(":memory:"));
    const change = (to: string) => {
      const c = proposePolicyChange(own, { changes: [{ key: "ap.alone_eur", to }], reason: "limit" }, "human", now).proposal_id;
      approveSigned(own, c, now, "max");
      executePolicyChange(own, c, now);
      return c;
    };
    const paidByCode = (l: ReturnType<typeof pending>, source: string) => {
      const version = (own.prepare("SELECT MAX(version) AS v FROM policy_versions").get() as { v: number | null }).v;
      forgeApproval(own, l.id, l.sha, "policy");
      own.prepare("UPDATE approvals SET policy_version = ? WHERE proposal_id = ?").run(version, l.id);
      own.prepare("UPDATE proposals SET status = 'EXECUTED' WHERE proposal_id = ?").run(l.id);
      forgeRow(own, l.id, "proposal.within_limit", { terms_sha256: l.sha, agent: "payer", limit: "EUR 2000.00", limit_source: source, policy_version: version });
      return l.id;
    };
    // A test company's default stands behind this one; its record says that the CFO signed it.
    expect(setSystemDefaultAloneLimit(own, "2000.00", now)).toBe(true);
    const byDefault = paidByCode(pending(own), "signed by the CFO with the passkey (P-0001)");
    writeCheckpoint(own);
    const pack = buildDisputePack(own, byDefault, now)!;
    expect(pack.body.mandate).toMatchObject({ kind: "policy_limit", limit: { currency: "EUR", amount: "2000.00" }, source: SYSTEM_DEFAULT_LABEL });
    expect(readDossier(own, byDefault, now)!.signature).toMatchObject({ verifies: true, by: "code", signed_in: null, detail: `no person signed this payment: Purser's code approved it within a default limit that nobody signed (a limit to pay alone of EUR 2000.00, ${SYSTEM_DEFAULT_LABEL})` });
    const old = change("1500.00");
    change("100.00");
    forgeRow(own, "ap.alone_eur", "policy.changed", { key: "ap.alone_eur", label: "x", from: "100.00", to: "1500.00", proposal_id: old });
    const onCopy = paidByCode(pending(own), `signed by the CFO with the passkey (${old})`);
    writeCheckpoint(own);
    expect(refusal(own, onCopy)).toMatch(/does not stand: .*no limit to pay alone was in force then/);
    expect(readDossier(own, onCopy, now)!.signature).toMatchObject({ verifies: false });
    own.close();
  });

  it("a ledger that does not match its latest signed checkpoint: no pack of a payment or of a card purchase, and nothing is signed", async () => {
    const { own, id } = pending();
    approveSigned(own, id, now, "max");
    const cards = openDb(":memory:");
    const issuing = new FakeIssuing();
    await setupCards(cards, issuing, now);
    const bought = await buyPlan(cards, issuing, "packwise-starter", now);
    const key = withPq({ key: fx.key.key, publicKey: fx.key.publicKey, keyId: keyIdOf(fx.key.publicKey) });
    for (const [ledger, what] of [[own, id], [cards, bought.transactionId]] as const) {
      expect(refusal(ledger, what)).toMatch(/^made: /);
      const { n } = ledger.prepare("SELECT MAX(seq) AS n FROM audit_log").get() as { n: number };
      const line = JSON.stringify(signCheckpoint({ v: "purser.checkpoint/v1", n: 1, entries: n, head: "c".repeat(64), ts: now.toISOString(), key_id: key.keyId, public_key: key.publicKey, prev: "0".repeat(64) }, key.key, key.pq));
      useHostedCheckpoints(ledger, { signer: key, store: { id: `test:rewritten:${what}`, path: null, read: () => `${line}\n`, append: () => undefined } });
      expect(refusal(ledger, what)).toMatch(/does not match its latest signed audit checkpoint/);
      ledger.close();
    }
  });

  it("npm run dispute-evidence loads the runner's seal key itself: the planted passkey gets no file, the CFO's gets its pack, and without the key only a card purchase does", async () => {
    const keys = join(fx.dir, "keys"), elsewhere = join(fx.dir, "no-keys");
    for (const d of [keys, elsewhere]) mkdirSync(d);
    writeFileSync(join(keys, SEAL_KEY_FILE), `${KEY}\n`, { mode: 0o600 });
    useEnrolmentSealKey(KEY);
    const run = (name: string, dir: string, approve: (l: ReturnType<typeof pending>) => void) => {
      const path = join(fx.dir, `${name}.sqlite`), out = join(fx.dir, `${name}.json`);
      const l = pending(openDb(path));
      approve(l);
      l.own.close();
      return ask(path, dir, l.id, out);
    };
    const ask = (path: string, dir: string, id: string, out: string) => {
      const r = spawnSync(process.execPath, ["--import", "tsx", resolve(import.meta.dirname, "../src/cli/disputeEvidence.ts"), id, "--out", out], { encoding: "utf8", env: { ...process.env, KIT11_DB: path, KIT11_KEYS_DIR: dir, [SEAL_KEY_ENV]: "" } });
      return { code: r.status, words: `${r.stdout}${r.stderr}`, out };
    };
    const forged = run("forged", keys, (l) => forgePasskeyApproval(l.own, l.id, l.sha));
    expect(forged.code, forged.words).toBe(1);
    expect(forged.words).toMatch(/REFUSED .*does not stand: .*enrolment seal/);
    expect(existsSync(forged.out)).toBe(false);
    const honest = run("honest", keys, (l) => { approveSigned(l.own, l.id, now, "max"); });
    expect(honest.code, honest.words).toBe(0);
    const made = JSON.parse(readFileSync(honest.out, "utf8")) as DisputePack;
    expect(made.body.mandate.kind).toBe("passkey_signed_terms");
    expect(failed(made)).toEqual([]);
    const none = run("none", elsewhere, (l) => { approveSigned(l.own, l.id, now, "max"); });
    expect(none.code, none.words).toBe(1);
    expect(none.words).toMatch(/enrolment seal key is not here/);
    expect(existsSync(none.out)).toBe(false);
    // A card purchase rests on the card's limit, not on a passkey: its pack is made here too.
    const file = join(fx.dir, "none.sqlite"), issuing = new FakeIssuing(), books = openDb(file);
    await setupCards(books, issuing, now);
    const bought = await buyPlan(books, issuing, "packwise-starter", now);
    books.close();
    const card = ask(file, elsewhere, bought.transactionId, join(fx.dir, "card.json"));
    expect(card.code, card.words).toBe(0);
    expect(existsSync(join(elsewhere, SEAL_KEY_FILE))).toBe(false); // and it makes no key of its own
  }, 240_000);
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
  }, 240_000);
});
