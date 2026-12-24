// Saying no to a payment, or taking a request back, before it is signed (docs/withdraw.md; src/policy/withdraw.ts).
// Breaks if a withdraw goes through after anybody signed or anything may have left, if somebody other than the filer
// takes a request back or somebody without the right says no, if a withdrawn proposal can be approved, run or resumed,
// if a race has two winners or none, if a second withdraw writes anything, if a batch is half withdrawn, or if the
// reason gets anywhere but the one audit row.
import { describe, expect, it } from "vitest";
import { verifyAuditChain } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { withFiler } from "../src/engine/filedBy.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { beginExecution, cancelApproved, createProposal, nextProposalId, resuming } from "../src/policy/approvals.js";
import { createBatch, removeBatchLine } from "../src/policy/batch.js";
import { ensureSecondKeyTables } from "../src/policy/secondKey.js";
import { withdrawPending, type Withdrawer } from "../src/policy/withdraw.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";

const RP = "purser.example", ORIGIN = `https://${RP}`;
const NOW = new Date("2026-12-24T10:00:00Z");
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
let tickets = 0, counter = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem =>
  ({ ticket: `t-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: NOW.toISOString() });

async function enrol(db: DB, label = "cfo"): Promise<FakeAuthenticator> {
  const phone = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, { rpId: RP, origin: ORIGIN }, NOW);
  await processRegistration(db, item("registration", { code, credential: phone.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP }) }), { label }, NOW);
  confirmPasskey(db, fingerprintOf(phone.spkiSha256), NOW);
  return phone;
}
function file(db: DB, filer: string | undefined = "u-filer", over: Record<string, unknown> = {}): { id: string; hash: string } {
  const id = nextProposalId(db), payee = "Bergtex Textil GmbH";
  const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: "2026-12-25T10:00:00Z", amount: "1850.00", currency: "EUR", vendor: payee, beneficiary_name: payee, iban_last4: "3000", invoice_no: `BTX-${id}`, transfer_request_id: `rid-${id}`, test_money: true, ...over } as unknown as Terms;
  withFiler(filer, () => createProposal(db, { terms, createdBy: "treasury" }, NOW));
  return { id, hash: termsHash(terms) };
}
const sign = (phone: FakeAuthenticator, id: string, hash: string) =>
  item("assertion", { proposal_id: id, terms_sha256: hash, credential: phone.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: ++counter }) }, id);
const status = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const rows = (db: DB, event: string) => (db.prepare("SELECT actor, subject, payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { actor: string; subject: string; payload_json: string }[]).map((r) => ({ ...(JSON.parse(r.payload_json) as Record<string, unknown>), actor: r.actor, subject: r.subject }) as Record<string, unknown>);
const count = (db: DB) => (db.prepare("SELECT COUNT(*) AS n FROM audit_log").get() as { n: number }).n;
const FILER: Withdrawer = { as: "take_back", by: "Filer", by_id: "u-filer", may_refuse: false };
const CFO: Withdrawer = { as: "no", by: "The CFO", by_id: "u-cfo", may_refuse: true };
const refused = (db: DB, id: string, code: string, words: RegExp, who: Withdrawer = CFO, when = NOW) => {
  const before = [status(db, id), count(db)];
  const out = withdrawPending(db, id, who, when);
  expect(out).toMatchObject({ ok: false, code });
  expect((out as { reason: string }).reason).toMatch(words);
  expect([status(db, id), count(db)]).toEqual(before);
};
const BOTH = [FILER, CFO];

describe("who may withdraw", () => {
  it("the filer takes it back: closed for good, with who, when and why in the audit log, and the chain still verifies", () => {
    const db = openDb(":memory:"), { id, hash } = file(db);
    expect(withdrawPending(db, id, { ...FILER, reason: "  wrong supplier\u0007 " }, NOW)).toMatchObject({ ok: true, again: false, as: "take_back", withdrawn: [id], at: NOW.toISOString(), by: "Filer" });
    expect(status(db, id)).toBe("NEEDS_REAPPROVAL");
    expect(rows(db, "proposal.withdrawn")).toEqual([expect.objectContaining({ actor: "human", subject: id, as: "take_back", by: "Filer", by_id: "u-filer", terms_sha256: hash, reason: "wrong supplier" })]);
    expect(rows(db, "proposal.rejected")).toEqual([]);
    expect(verifyAuditChain(db)).toMatchObject({ ok: true });
  });
  it("the CFO or an owner says no: rejected, without a signature and without an approval row", () => {
    const db = openDb(":memory:"), { id } = file(db);
    expect(withdrawPending(db, id, CFO, NOW)).toMatchObject({ ok: true, as: "no", withdrawn: [id] });
    expect(status(db, id)).toBe("REJECTED");
    expect(db.prepare("SELECT 1 FROM approvals").get()).toBeUndefined();
    expect(rows(db, "proposal.withdrawn")[0]).toMatchObject({ as: "no", reason: null });
  });
  it("somebody else does not take it back, and somebody without the right does not say no", () => {
    const db = openDb(":memory:"), { id } = file(db);
    refused(db, id, "not_yours", /the person who filed/i, { ...FILER, by_id: "u-other" });
    refused(db, id, "not_yours", /the person who filed/i, { ...FILER, by_id: "u-cfo", may_refuse: true });
    refused(db, id, "not_yours", /the person who filed/i, { ...FILER, by_id: "" });
    refused(db, id, "not_allowed", /CFO or an owner/i, { ...CFO, may_refuse: false });
    refused(db, id, "not_allowed", /CFO or an owner/i, { ...CFO, by_id: "u-filer", may_refuse: false });
  });
  it("a request a key filed, or one from before, has no filer: nobody takes it back, the CFO can still say no", () => {
    const db = openDb(":memory:"), { id } = file(db, "");
    refused(db, id, "not_yours", /CFO or an owner/i, FILER);
    refused(db, id, "not_yours", /CFO or an owner/i, { ...FILER, by_id: "" });
    expect(withdrawPending(db, id, CFO, NOW)).toMatchObject({ ok: true });
  });
  it("an unknown proposal, a policy change and a payee are not withdrawn this way", () => {
    const db = openDb(":memory:");
    expect(withdrawPending(db, "P-9999", CFO, NOW)).toMatchObject({ ok: false, code: "not_found" });
    for (const kind of ["payee_add", "mcp_firewall_call"]) refused(db, file(db, "u-filer", { kind }).id, "not_a_payment", /only a payment/i);
  });
  it("cuts the reason at 300 characters", () => {
    const db = openDb(":memory:"), { id } = file(db);
    withdrawPending(db, id, { ...CFO, reason: "x".repeat(900) }, NOW);
    expect(rows(db, "proposal.withdrawn")[0]!.reason).toHaveLength(300);
  });
});

describe("only while nobody signed and nothing left", () => {
  for (const who of BOTH) {
    it(`${who.as}: refused once it is signed, and says to cancel it`, async () => {
      const db = openDb(":memory:"), phone = await enrol(db), { id, hash } = file(db);
      expect((await processAssertion(db, sign(phone, id, hash), NOW)).status).toBe("approved");
      refused(db, id, "signed", /cancel/i, who);
      expect(cancelApproved(db, id, { by: "cfo", how: "test" }, NOW)).toMatchObject({ ok: true });
    });
    it(`${who.as}: refused after the first of two signatures, and after the first of two keys`, () => {
      const db = openDb(":memory:"), a = file(db), b = file(db);
      db.prepare("INSERT INTO cosignatures (proposal_id, credential_id, person, approver, terms_sha256, assertion_sha256, created_at) VALUES (?, 'c1', 'A', 'A', ?, 'x', ?)").run(a.id, a.hash, NOW.toISOString());
      refused(db, a.id, "first_signature", /second person does not sign/i, who);
      ensureSecondKeyTables(db);
      db.prepare("INSERT INTO second_factors (proposal_id, credential_id, person, factor, terms_sha256, assertion_sha256, created_at) VALUES (?, 'c1', 'A', 'passkey', ?, 'x', ?)").run(b.id, b.hash, NOW.toISOString());
      refused(db, b.id, "first_signature", /first key/i, who);
    });
    it(`${who.as}: refused while anything may be at the bank`, () => {
      const db = openDb(":memory:");
      const step = file(db), held = file(db), sent = file(db), again = file(db), conv = file(db, "u-filer", { conversion: { request_id: "fx-1" } }), odd = file(db);
      db.pragma("foreign_keys = OFF");
      db.prepare("INSERT INTO money_steps (action_id, n, step, key, status, updated_at) VALUES (?, 1, 'payout', 'k', 'STARTED', ?)").run(step.id, NOW.toISOString());
      refused(db, step.id, "may_have_left", /look it up/i, who);
      db.prepare("INSERT INTO payout_reservations (key, proposal_id, currency, cents, status, updated_at) VALUES ('k', ?, 'EUR', 1, 'HELD', ?)").run(held.id, NOW.toISOString());
      refused(db, held.id, "may_have_left", /look it up/i, who);
      const transfer = db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, replaces_request_id, updated_at) VALUES (?, 'x', '1.00', 'EUR', 'LOCAL', '0.00', ?, ?, ?, '2026-12-24T10:00:00Z')");
      transfer.run(`rid-${sent.id}`, "SUBMITTING", sent.hash, null);
      refused(db, sent.id, "may_have_left", /look it up/i, who);
      db.exec("DROP TRIGGER one_live_transfer_per_bill; DROP INDEX IF EXISTS one_live_transfer_per_invoice;");
      transfer.run("another", "CANCELLED", again.hash, `rid-${again.id}`);
      refused(db, again.id, "may_have_left", /look it up/i, who);
      db.prepare("INSERT INTO fx_conversions (conversion_id, quote_id, request_id, buy_amount, sell_amount, status, approval_sha256) VALUES ('c', 'q', 'fx-1', '1.00', '1.00', 'SETTLED', ?)").run(conv.hash);
      refused(db, conv.id, "may_have_left", /look it up/i, who);
      db.prepare("INSERT INTO bank_files (proposal_id, request_id, terms_sha256, msg_id, xml, xml_sha256, filed_at) VALUES (?, 'r', ?, 'm', '<x/>', 's', ?)").run(odd.id, odd.hash, NOW.toISOString());
      refused(db, odd.id, "may_have_left", /look it up/i, who);
    });
    it(`${who.as}: refused when it is over, and when its terms cannot be read`, () => {
      const db = openDb(":memory:"), late = file(db), torn = file(db);
      refused(db, late.id, "over", /ran out/i, who, at(60 * 48));
      db.prepare("UPDATE proposals SET terms_json = '{' WHERE proposal_id = ?").run(torn.id);
      refused(db, torn.id, "may_have_left", /cannot be read/i, who);
      for (const s of ["EXECUTING", "EXECUTED", "FAILED", "EXPIRED", "SUPERSEDED", "NEEDS_REAPPROVAL", "REJECTED"]) {
        const { id } = file(db);
        db.prepare("UPDATE proposals SET status = ? WHERE proposal_id = ?").run(s, id);
        const out = withdrawPending(db, id, who, NOW);
        expect(out, s).toMatchObject({ ok: false });
        expect(status(db, id)).toBe(s);
      }
    });
  }
  it("a reservation already released stops nothing", () => {
    const db = openDb(":memory:"), { id } = file(db);
    db.prepare("INSERT INTO payout_reservations (key, proposal_id, currency, cents, status, updated_at) VALUES ('k', ?, 'EUR', 1, 'RELEASED', ?)").run(id, NOW.toISOString());
    expect(withdrawPending(db, id, CFO, NOW)).toMatchObject({ ok: true });
  });
});

describe("the end of it, and races", () => {
  for (const who of BOTH) it(`${who.as}: never approved, run or resumed again; the late signer is told, and it approves nothing`, async () => {
    const db = openDb(":memory:"), phone = await enrol(db), { id, hash } = file(db);
    expect(withdrawPending(db, id, who, NOW).ok).toBe(true);
    const end = status(db, id);
    const late = await processAssertion(db, sign(phone, id, hash), NOW);
    expect(late.status).toBe("refused");
    expect(late.message).toMatch(who.as === "no" ? /The CFO said no to it on 2026-12-24/ : /Filer took it back on 2026-12-24/);
    expect(late.message).toMatch(/nothing was approved/i);
    expect(db.prepare("SELECT 1 FROM approvals").get()).toBeUndefined();
    expect(() => beginExecution(db, id, () => {}, NOW)).toThrow();
    resuming.add(db, id);
    expect(() => beginExecution(db, id, () => {}, NOW)).toThrow();
    resuming.delete(db, id);
    expect(status(db, id)).toBe(end);
  });
  it("signed and withdrawn at the same moment: exactly one wins, whichever comes first", async () => {
    for (const first of ["sign", "withdraw"]) {
      const db = openDb(":memory:"), phone = await enrol(db), { id, hash } = file(db);
      const signing = () => processAssertion(db, sign(phone, id, hash), NOW), withdrawing = async () => withdrawPending(db, id, CFO, NOW);
      const [s, w] = first === "sign" ? await Promise.all([signing(), withdrawing()]) : await Promise.all([withdrawing(), signing()]).then(([x, y]) => [y, x] as const);
      const signed = s.status === "approved";
      expect(signed).not.toBe(w.ok);
      expect(status(db, id)).toBe(signed ? "APPROVED" : "REJECTED");
    }
  });
  it("a second withdraw is a calm answer that writes nothing, whoever asks", () => {
    const db = openDb(":memory:"), { id } = file(db);
    withdrawPending(db, id, FILER, NOW);
    const n = count(db);
    for (const who of BOTH) expect(withdrawPending(db, id, who, at(5))).toMatchObject({ ok: true, again: true, as: "take_back", by: "Filer", at: NOW.toISOString() });
    expect(count(db)).toBe(n);
    // Nobody else learns more from it than a refusal.
    refused(db, id, "not_yours", /the person who filed/i, { ...FILER, by_id: "u-other" });
  });
});

describe("a batch", () => {
  const batch = (db: DB) => withFiler("u-filer", () => { const a = file(db), b = file(db); return { a, b, id: createBatch(db, [a.id, b.id], "treasury", NOW).proposal_id }; });
  for (const who of BOTH) it(`${who.as}: closes with every line, each with its own row`, () => {
    const db = openDb(":memory:"), { a, b, id } = batch(db);
    expect(withdrawPending(db, id, who, NOW)).toMatchObject({ ok: true, withdrawn: [id, a.id, b.id] });
    expect(new Set([id, a.id, b.id].map((x) => status(db, x)))).toEqual(new Set([who.as === "no" ? "REJECTED" : "NEEDS_REAPPROVAL"]));
    expect(rows(db, "proposal.withdrawn").map((r) => [r.subject, r.batch ?? null])).toEqual([[id, null], [a.id, { id }], [b.id, { id }]]);
  });
  it("one line that may have left stops it all, and a line alone is refused while its batch waits", () => {
    const db = openDb(":memory:"), { a, b, id } = batch(db);
    refused(db, a.id, "in_batch", new RegExp(id));
    db.prepare("INSERT INTO money_steps (action_id, n, step, key, status, updated_at) VALUES (?, 1, 'payout', 'k', 'STARTED', ?)").run(b.id, NOW.toISOString());
    refused(db, id, "may_have_left", new RegExp(b.id));
    expect(status(db, a.id)).toBe("PENDING_APPROVAL");
  });
  it("the batch that replaces one a line was taken out of keeps its filer", () => {
    const db = openDb(":memory:"), { a, id } = batch(db);
    const next = removeBatchLine(db, id, a.id, "The CFO", NOW)!;
    refused(db, next.proposal_id, "not_yours", /the person who filed/i, { ...FILER, by_id: "u-other" });
    expect(withdrawPending(db, next.proposal_id, FILER, NOW)).toMatchObject({ ok: true });
  });
});
