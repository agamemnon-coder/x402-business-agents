// What happens to money when the network, the browser or the server fails on the way from the CFO's passkey to the
// bank (docs/security/approval-resilience.md). A founder asked: the CFO signs, the call times out, nobody knows whether
// money moved; is the signed approval consumed on first submission, so a retry reconciles instead of paying twice?
//
// Each case here runs the real engine (src/engine/host.ts, the class Purser Cloud's Durable Object runs) or the real
// assertion path (src/passkey/process.ts) on an in-memory ledger, with the stand-in bank (test money) and a software
// passkey. Nothing reaches the network. The rail-side lost answer (Airwallex accepts the transfer, the answer is lost) is
// not repeated here: docs/zero-trust.md row rail-fails-after-accepting and docs/runs/2026-11-20-airwallex-replay.md.
import { createHash } from "node:crypto";
import Database from "better-sqlite3";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { useDocStore, type DocStore } from "../src/ap/docStore.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost, parserOnly, REFUSED_TERMS_NOT_ON_SCREEN } from "../src/engine/host.js";
import { bankToText, standInBank, type BankStore } from "../src/engine/standInBank.js";
import { execute } from "../src/executors/index.js";
import { closeUnsent } from "../src/finance/closeUnsent.js";
import { reconcile } from "../src/finance/reconcile.js";
import { RETURNED_EVENT } from "../src/payouts/follow.js";
import { checkEvent, recordEvent } from "../src/policy/airwallexEvents.js";
import { termsHash, TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { createProposal } from "../src/policy/approvals.js";
import { ANOTHER_PAYMENT, CANNOT_RUN_AS_SIGNED, NEVER_ANEW, recordBlocked, recordLookupClear } from "../src/policy/blocked.js";
import { refuseIfFiled, SENT_WORDS, type OutsidePayouts } from "../src/payouts/outside.js";
import { chaos, resumeInterrupted } from "../src/policy/saga.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import type { VaultSink } from "../src/vault/sink.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

// The sample invoice is due 16 Nov 2026; the date is held where test/engine-host.test.ts holds it (no date bomb).
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-11-10T09:00:00Z")); });
afterAll(() => { vi.useRealTimers(); });
afterEach(() => { chaos.at = null; });

const RP = "engine.example.invalid";
const ORIGIN = `https://${RP}`;
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const count = (db: DB, sql: string, ...args: unknown[]) => (db.prepare(sql).get(...args) as { n: number }).n;
const statusOf = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;

function memoryDocs(): DocStore {
  const kept = new Map<string, Buffer>();
  return {
    put: (sha, bytes) => { if (!kept.has(`mem:${sha}`)) kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; },
    get: (path) => { const b = kept.get(path); if (!b) throw new Error(`no document at ${path}`); return b; },
  };
}
function memoryVault(): VaultSink {
  const files = new Map<string, Buffer>();
  return {
    name: "memory",
    stat: async (path) => { const b = files.get(path); return b ? { sha256: sha256(b), bytes: b.length } : null; },
    create: async (path, bytes) => { if (files.has(path)) throw new Error(`${path} is already in the vault`); files.set(path, bytes); },
    readIndex: async (path) => files.get(path)?.toString("utf8") ?? null,
    writeIndex: async (path, text) => { files.set(path, Buffer.from(text)); },
    read: async (path) => files.get(path) ?? null,
  };
}

/** One company's engine: a ledger, its documents, the stand-in bank kept as text, the archive, and the CFO's phone. */
function company() {
  const db = openDb(":memory:");
  const docs = memoryDocs();
  useDocStore(db, docs);
  const bankStore: BankStore & { text: string | null } = { text: null, load() { return this.text; }, save(text: string) { this.text = text; } };
  const vault = memoryVault();
  /** A host over a ledger and the bank store, as the Durable Object builds one each time its memory is new; or over a
   *  bank that kept what it did (a real bank keeps a transfer whatever Purser's process remembered). */
  const hostOver = (ledger: DB, kept?: ReturnType<typeof standInBank>) => {
    useDocStore(ledger, docs);
    const bank = kept ?? standInBank(bankStore);
    const host = new EngineHost({
      db: ledger, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => bankStore.save(bankToText(bank)),
      rp: { rpId: RP, origin: ORIGIN }, company: { name: "Resilience Test Co", lang: "en" }, vault, feed: null,
    });
    return { host, bank };
  };
  const { host, bank } = hostOver(db);
  return { db, bankStore, host, bank, hostOver, phone: new FakeAuthenticator() };
}
type Company = ReturnType<typeof company>;

/** Seeded, the passkey set up, the sample invoice uploaded and filed for payment: everything before the CFO's Face ID. */
async function waitingForCfo(c: Company) {
  await c.host.seed();
  const up = await c.host.upload({ bytes: await pdfOf(EN), filename: "bergtex-BTX-2026-21.pdf" });
  const start = await c.host.passkeyStart();
  await c.host.passkeyFinish({ code: start.code, credential: c.phone.register({ challenge: start.challenge, origin: ORIGIN, rpId: RP }), label: "Test CFO" });
  const out = await c.host.propose(up.invoice!.id);
  if (!out.ok) throw new Error(out.reason);
  return out.proposal;
}

/** A second invoice of the same supplier (another number, another amount), filed for payment. */
const SECOND = EN.replace(/BTX-2026-21/g, "BTX-2026-22").replace("1,554.62", "1,000.00").replace("295.38", "190.00").replace("1,850.00", "1,190.00").replace("2 November", "3 November").replace("16 November", "17 November");
async function secondInvoice(c: Company) {
  const up = await c.host.upload({ bytes: await pdfOf(SECOND), filename: "bergtex-BTX-2026-22.pdf" });
  const out = await c.host.propose(up.invoice!.id);
  if (!out.ok) throw new Error(out.reason);
  return out.proposal;
}

let counter = 0;
/** One Face ID on the CFO's phone over this proposal's challenge: the request body the approval page sends. */
const faceId = (c: Company, p: { id: string; terms_sha256: string; challenge: string }) =>
  ({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: c.phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) });

describe("1. the connection drops before the signature reaches the server", () => {
  it("nothing was received, so nothing changed; the CFO signs again and it is paid once; the first signature, arriving late, is answered already", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    const lost = faceId(c, p); // signed on the phone, never delivered
    expect(statusOf(c.db, p.id)).toBe("PENDING_APPROVAL");
    expect(count(c.db, "SELECT COUNT(*) AS n FROM approvals")).toBe(0);

    const again = await c.host.approve(faceId(c, p));
    expect(again).toMatchObject({ status: "approved", settled: { invoice_status: "paid", transfer_status: "PAID" } });
    expect(c.bank.transfers).toHaveLength(1);

    // The first one turns up after all (the browser's own resend, a proxy, someone who copied it): nothing runs again.
    expect(await c.host.approve(lost)).toEqual({ status: "already", message: `${p.id} is already EXECUTED`, settled: null });
    expect(c.bank.transfers).toHaveLength(1);
    expect(count(c.db, "SELECT COUNT(*) AS n FROM approvals")).toBe(1);
    expect(count(c.db, "SELECT COUNT(*) AS n FROM transfers")).toBe(1);
  });
});

describe("2. the server accepted the approval and the answer was lost (the commenter's case, browser side)", () => {
  it("the same request sent again is answered with what came of it; a new Face ID, too; one approval, one transfer", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    const request = faceId(c, p);
    const first = await c.host.approve(request);
    expect(first).toMatchObject({ status: "approved", settled: { invoice_status: "paid", transfer_status: "PAID" } });
    // The answer never reached the browser. A resend of the very same body (a retry, a reload that posts again):
    expect(await c.host.approve(request)).toEqual({ status: "already", message: `this signature was already handled: ${p.id} is EXECUTED`, settled: null });
    // The CFO taps Approve again: a new Face ID, a new signature over the same terms.
    expect(await c.host.approve(faceId(c, p))).toEqual({ status: "already", message: `${p.id} is already EXECUTED`, settled: null });
    // A reload reads where it stands.
    expect(c.host.proposal(p.id)!.status).toBe("EXECUTED");
    expect(c.host.invoice("AP-0001")).toMatchObject({ status: "paid" });
    expect(c.bank.transfers).toHaveLength(1);
    expect(count(c.db, "SELECT COUNT(*) AS n FROM approvals")).toBe(1);
    expect(count(c.db, "SELECT COUNT(*) AS n FROM passkey_assertions")).toBe(1);
    expect(count(c.db, "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'proposal.approved'")).toBe(1);
    expect(count(c.db, "SELECT COUNT(*) AS n FROM transfers")).toBe(1);
  });

  it("when the payment failed at the bank: tapping Approve again pays nothing, the retry route pays once", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    c.bank.createTransfer = async () => { throw new Error("the stand-in bank is away"); };
    const first = await c.host.approve(faceId(c, p));
    expect(first.status).toBe("approved");
    expect(statusOf(c.db, p.id)).toBe("FAILED");
    delete (c.bank as { createTransfer?: unknown }).createTransfer;

    // The answer was lost; the CFO taps again. The approval is spent: nothing runs.
    expect(await c.host.approve(faceId(c, p))).toEqual({ status: "already", message: `${p.id} is already FAILED`, settled: null });
    expect(c.bank.transfers).toHaveLength(0);
    // The retry runs the executor's own resume path (the payout looked up by its request id first): paid once.
    expect(await c.host.retry(p.id)).toMatchObject({ status: "retried", settled: { transfer_status: "PAID" } });
    expect(await c.host.approve(faceId(c, p))).toMatchObject({ status: "already" });
    expect(c.bank.transfers).toHaveLength(1);
    expect(count(c.db, "SELECT COUNT(*) AS n FROM approvals")).toBe(1);
  });
});

describe("6. a captured signature sent again", () => {
  it("for its own proposal: answered already; for another proposal: refused, whatever terms hash is sent with it", async () => {
    const c = company();
    const p1 = await waitingForCfo(c);
    const captured = faceId(c, p1);
    expect((await c.host.approve(captured)).status).toBe("approved");
    const p2 = await secondInvoice(c);
    // The same signature for P-0001 again.
    expect(await c.host.approve(captured)).toMatchObject({ status: "already", settled: null });
    // Moved to P-0002, with P-0001's hash: not the terms on screen.
    expect(await c.host.approve({ ...captured, proposal_id: p2.id })).toEqual({ status: "refused", message: REFUSED_TERMS_NOT_ON_SCREEN, settled: null });
    // Moved to P-0002, with P-0002's hash: a signature already handled is answered with what came of it (P-0001's).
    expect(await c.host.approve({ ...captured, proposal_id: p2.id, terms_sha256: p2.terms_sha256 })).toEqual({ status: "already", message: `this signature was already handled: ${p1.id} is EXECUTED`, settled: null });
    // One never handled (captured in transit), moved to P-0002 with P-0002's hash: it is over P-0001's challenge, so it does not verify.
    const unsent = faceId(c, p1);
    const moved = await c.host.approve({ ...unsent, proposal_id: p2.id, terms_sha256: p2.terms_sha256 });
    expect(moved).toEqual({ status: "refused", message: "This signature is over other terms than the ones on screen. Nothing was paid.", settled: null, signature_refused: true });
    expect(statusOf(c.db, p2.id)).toBe("PENDING_APPROVAL");
    expect(c.bank.transfers).toHaveLength(1);
  });
});

/** The stored terms one cent higher, with their hash changed too (rehash) or left alone. */
const plusOneCent = (db: DB, id: string, rehash: boolean) => {
  const row = db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(id) as { terms_json: string };
  const t = JSON.parse(row.terms_json) as Record<string, unknown>;
  const cents = Math.round(Number(t.amount) * 100) + 1;
  const changed = { ...t, amount: (cents / 100).toFixed(2) };
  db.prepare(`UPDATE proposals SET terms_json = ?${rehash ? ", terms_sha256 = ?" : ""} WHERE proposal_id = ?`).run(...[JSON.stringify(changed), ...(rehash ? [termsHash(changed as unknown as Terms)] : []), id]);
};

describe("8. the terms change by one cent between the page and the signature", () => {
  it("the stored terms changed and re-hashed: the CFO's signature over the page's terms is refused, and so is that signature sent with the new hash", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    const request = faceId(c, p); // over the terms the page showed
    plusOneCent(c.db, p.id, true);
    expect(await c.host.approve(request)).toEqual({ status: "refused", message: REFUSED_TERMS_NOT_ON_SCREEN, settled: null });
    const newHash = (c.db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(p.id) as { terms_sha256: string }).terms_sha256;
    expect((await c.host.approve({ ...request, terms_sha256: newHash })).status).toBe("refused");
    expect(statusOf(c.db, p.id)).toBe("PENDING_APPROVAL");
    expect(c.bank.transfers).toHaveLength(0);
    expect(count(c.db, "SELECT COUNT(*) AS n FROM approvals")).toBe(0);
  });

  it("the stored terms changed and the hash column left alone: refused as terms that no longer match their hash", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    plusOneCent(c.db, p.id, false);
    const out = await c.host.approve(faceId(c, p));
    expect(out).toEqual({ status: "refused", message: `the stored terms of ${p.id} no longer match their hash`, settled: null });
    expect(c.bank.transfers).toHaveLength(0);
    expect(count(c.db, "SELECT COUNT(*) AS n FROM approvals")).toBe(0);
  });
});

describe("7. the server dies after the approval was stored (Purser Cloud's engine; open item A)", () => {
  /** The approval stored, and the engine gone before the payment began: exactly what host.approve commits before it pays
   *  (the signature verified and the decision stored, in one transaction). `after`: the engine started again, its memory new. */
  async function neverBegan(c: Company, p: { id: string; terms_sha256: string; challenge: string }) {
    const item: InboxItem = { ticket: "engine", kind: "assertion", proposal_id: null, body: JSON.stringify(faceId(c, p)), received_at: new Date().toISOString() };
    expect((await processAssertion(c.db, item)).status).toBe("approved");
    expect(statusOf(c.db, p.id)).toBe("APPROVED");
    return c.hostOver(c.db);
  }

  // Changed on purpose, 22 Dec 2026: retry said "nothing to try again" here, and only a restart's resume paid it.
  it("before the payment began: retry pays it once, then a retry, a resume and a new Face ID do nothing", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    const after = await neverBegan(c, p);
    expect(await after.host.approve(faceId(c, p))).toEqual({ status: "already", message: `${p.id} is already APPROVED`, settled: null });
    expect(after.bank.transfers).toHaveLength(0);

    expect(await after.host.retry(p.id)).toMatchObject({ status: "retried", settled: { invoice_status: "paid", transfer_status: "PAID", error: null } });
    expect(after.bank.transfers).toHaveLength(1);

    expect(await after.host.retry(p.id)).toEqual({ status: "nothing_to_retry", message: `${p.id} is EXECUTED: there is nothing to try again; the bank has paid it. Do not pay it by hand`, settled: null });
    expect((await after.host.resume()).resumed).toEqual([]);
    expect(await after.host.approve(faceId(c, p))).toMatchObject({ status: "already" });
    expect(after.bank.transfers).toHaveLength(1);
    expect(count(c.db, "SELECT COUNT(*) AS n FROM transfers")).toBe(1);
  });

  it("and the runner's restart path pays it once as well, whichever comes first", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    const after = await neverBegan(c, p);
    const resumed = await resumeInterrupted(c.db, (d, id) => execute(d, id, undefined, undefined, { rail: after.bank, sim: after.bank }));
    expect(resumed).toEqual([{ id: p.id, outcome: "EXECUTED" }]);
    expect((await after.host.retry(p.id)).status).toBe("nothing_to_retry");
    expect(await after.host.approve(faceId(c, p))).toMatchObject({ status: "already" });
    expect(after.bank.transfers).toHaveLength(1);
  });

  it("a retry with a resume at the same moment, in either order: paid once", async () => {
    for (const first of ["retry", "resume"] as const) {
      const c = company();
      const p = await waitingForCfo(c);
      const { host, bank } = await neverBegan(c, p);
      const both = first === "retry" ? [host.retry(p.id), host.resume()] : [host.resume(), host.retry(p.id)];
      const [a, b] = await Promise.all(both as unknown as [Promise<{ status?: string; resumed?: unknown[] }>, Promise<{ status?: string; resumed?: unknown[] }>]);
      if (first === "retry") { expect(a.status).toBe("retried"); expect(b.resumed).toEqual([]); }
      else { expect(a.resumed).toEqual([{ id: p.id, outcome: "EXECUTED" }]); expect(b.status).toBe("nothing_to_retry"); }
      expect(bank.transfers, first).toHaveLength(1);
      expect(count(c.db, "SELECT COUNT(*) AS n FROM transfers"), first).toBe(1);
    }
  });

  it("its stored terms one cent higher, with the hash changed too or left alone: a retry is refused and nothing is sent", async () => {
    for (const rehash of [true, false]) {
      const c = company();
      const p = await waitingForCfo(c);
      const { host, bank } = await neverBegan(c, p);
      plusOneCent(c.db, p.id, rehash);
      for (let n = 0; n < 2; n++) {
        const out = await host.retry(p.id);
        expect(out.settled?.error, JSON.stringify(out)).toMatch(/hash|execution_refused|ledger_tampered/);
      }
      expect((await host.resume()).resumed.filter((r) => r.outcome === "EXECUTED")).toEqual([]);
      expect(bank.transfers, String(rehash)).toHaveLength(0);
      expect(count(c.db, "SELECT COUNT(*) AS n FROM transfers"), String(rehash)).toBe(0);
      expect(statusOf(c.db, p.id)).toBe("APPROVED");
      // The page says stop, not "try again" and not "pay it again".
      expect(host.proposal(p.id)!.again).toMatchObject({ state: "dead", check: expect.stringMatching(/terms_changed|unsigned|ledger_tampered/) });
      // Nor once its time has passed: too late does not undo what the check found.
      const was = Date.now();
      vi.setSystemTime(was + 20 * 86_400_000);
      try { expect(host.proposal(p.id)!.again).toMatchObject({ state: "dead", check: expect.stringMatching(/terms_changed|unsigned|ledger_tampered/) }); } finally { vi.setSystemTime(was); }
    }
  });

  it("says who approved it: a person's passkey, or Purser's code within the limit; never a person where none signed", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    const { host } = await neverBegan(c, p);
    expect(host.proposal(p.id)!.again).toEqual({ state: "not_started", by: "person" });
    c.db.prepare("UPDATE approvals SET method = 'policy' WHERE proposal_id = ?").run(p.id);
    expect(host.proposal(p.id)!.again).toEqual({ state: "not_started", by: "code" });
    // And an approval by code that has no record of the limit behind it pays nothing.
    expect((await host.retry(p.id)).settled?.error).toMatch(/execution_refused_unsigned/);
    expect(count(c.db, "SELECT COUNT(*) AS n FROM transfers")).toBe(0);
  });

  it("a look-up that gives no answer takes back nothing these terms cannot get past, also when a passing refusal came between", async () => {
    const silent = "the look-up gave no answer", at = new Date();
    for (const check of CANNOT_RUN_AS_SIGNED) for (const between of [false, true]) {
      const c = company(), p = await waitingForCfo(c), { host } = await neverBegan(c, p);
      const again = () => host.proposal(p.id)!.again, rows = () => count(c.db, "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'execution.blocked'");
      recordBlocked(c.db, p.id, "what was found", at, check);
      if (between) { recordBlocked(c.db, p.id, "the payee check is too old", at); expect(again(), check).toMatchObject({ state: "stopped", check: "other" }); }
      recordBlocked(c.db, p.id, silent, at, "payment_unchecked");
      expect(again(), `${check}, ${between}`).toMatchObject({ state: "dead", check, why: "what was found" });
      // Silent once more: nothing more to write.
      const n = rows();
      expect(n).toBe(between ? 3 : 1);
      recordBlocked(c.db, p.id, silent, at, "payment_unchecked");
      expect(rows()).toBe(n);
    }
  });

  it("another payment found stays the last word over a later quote that ended; with nothing found before, no answer is only stopped", async () => {
    const at = new Date();
    const run = async (...checks: string[]) => { const c = company(), p = await waitingForCfo(c), { host } = await neverBegan(c, p); for (const k of checks) recordBlocked(c.db, p.id, `${k}, in words`, at, k); return host.proposal(p.id)!.again; };
    expect(await run("already_paid", "quote", "payment_unchecked")).toMatchObject({ state: "dead", check: "already_paid" });
    expect(await run("ledger_tampered", "quote", "payment_unchecked")).toMatchObject({ state: "dead", check: "ledger_tampered" });
    expect(await run("eur_floor", "payment_unchecked")).toMatchObject({ state: "stopped", check: "payment_unchecked" });
  });

  it("a clear look-up ends only what it asked: on the usual route a file for the own bank, never a payment the ledger holds, one at Airwallex, or a tamper", async () => {
    const at = new Date(), clear = { filed: async () => [] } as unknown as OutsidePayouts, CLEAR = "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'execution.lookup_clear'";
    for (const check of NEVER_ANEW) {
      const c = company(), p = await waitingForCfo(c), { host } = await neverBegan(c, p);
      const over = check === "filed_at_own_bank", again = () => host.proposal(p.id)!.again;
      recordBlocked(c.db, p.id, "what was found", at, check);
      await refuseIfFiled(c.db, clear, p.id);
      recordBlocked(c.db, p.id, "EUR would now drop under its floor", at);
      recordBlocked(c.db, p.id, "the look-up gave no answer", at, "payment_unchecked");
      expect(again(), check).toMatchObject(over ? { state: "stopped", check: "payment_unchecked" } : { state: "dead", check, why: "what was found" });
      // Ended once: a second clear look-up has nothing to write. Without anything outside the ledger to ask, neither.
      await refuseIfFiled(c.db, clear, p.id); await refuseIfFiled(c.db, null, p.id);
      expect(count(c.db, CLEAR), check).toBe(over ? 1 : 0);
      if (!over) continue;
      // A tamper beside it still stands after the clear look-up; and the same file found again is written again.
      recordBlocked(c.db, p.id, "what was found", at, check);
      expect(again()).toMatchObject({ state: "dead", check });
      recordBlocked(c.db, p.id, "the hash differs", at, "terms_changed");
      await refuseIfFiled(c.db, clear, p.id);
      recordBlocked(c.db, p.id, "EUR would now drop under its floor", at);
      recordBlocked(c.db, p.id, "the look-up gave no answer", at, "payment_unchecked");
      expect(again()).toMatchObject({ state: "dead", check: "terms_changed" });
    }
    expect(ANOTHER_PAYMENT.every((k) => NEVER_ANEW.has(k))).toBe(true);
  });

  it("the same file found again right after a clear look-up is written again, though the words are the same", async () => {
    const c = company(), p = await waitingForCfo(c), { host } = await neverBegan(c, p), at = new Date();
    recordBlocked(c.db, p.id, "a file exists", at, "filed_at_own_bank");
    recordLookupClear(c.db, p.id, ["filed_at_own_bank"], at);
    recordBlocked(c.db, p.id, "a file exists", at, "filed_at_own_bank");
    recordBlocked(c.db, p.id, "EUR would now drop under its floor", at);
    recordBlocked(c.db, p.id, "the look-up gave no answer", at, "payment_unchecked");
    expect(host.proposal(p.id)!.again).toMatchObject({ state: "dead", check: "filed_at_own_bank" });
  });

  it("a finding that was ended is not the last word: with nothing recorded after it the payment is stopped, not dead, and a retry pays it once", async () => {
    const c = company(), p = await waitingForCfo(c), { host, bank } = await neverBegan(c, p), at = new Date();
    recordBlocked(c.db, p.id, "a file exists", at, "filed_at_own_bank");
    expect(host.proposal(p.id)!.again).toMatchObject({ state: "dead", check: "filed_at_own_bank" });
    recordLookupClear(c.db, p.id, ["filed_at_own_bank"], at);
    expect(host.proposal(p.id)!.again).toMatchObject({ state: "stopped", check: "other", why: expect.stringMatching(/asked again, it found none/) });
    // An earlier refusal that was never ended stands again, a tamper first of all.
    const d = company(), q = await waitingForCfo(d), w = await neverBegan(d, q);
    recordBlocked(d.db, q.id, "the hash differs", at, "terms_changed");
    recordBlocked(d.db, q.id, "a file exists", at, "filed_at_own_bank");
    recordLookupClear(d.db, q.id, ["filed_at_own_bank"], at);
    expect(w.host.proposal(q.id)!.again).toMatchObject({ state: "dead", check: "terms_changed" });
    // Past its time it only needs a new signature: nothing says it was paid elsewhere.
    expect(await host.retry(p.id)).toMatchObject({ status: "retried", settled: { transfer_status: "PAID" } });
    expect(bank.transfers).toHaveLength(1);
  });

  it("past its time after a finding was ended: a new signature, not 'do not pay the invoice again'", async () => {
    const c = company(), p = await waitingForCfo(c), { host } = await neverBegan(c, p), was = Date.now();
    recordBlocked(c.db, p.id, "a file exists", new Date(), "filed_at_own_bank");
    recordLookupClear(c.db, p.id, ["filed_at_own_bank"]);
    vi.setSystemTime(was + 20 * 86_400_000);
    try { expect((await host.retry(p.id)).message).toMatch(/it needs a new signature/); } finally { vi.setSystemTime(was); }
  });

  it("a finding ended by its words ends only the one its source said", async () => {
    const c = company(), p = await waitingForCfo(c), { host } = await neverBegan(c, p), at = new Date();
    recordBlocked(c.db, p.id, "Airwallex holds one", at, "paid_before_restore");
    recordBlocked(c.db, p.id, SENT_WORDS, at, "paid_before_restore");
    recordLookupClear(c.db, p.id, [{ check: "paid_before_restore", reason: SENT_WORDS }], at);
    expect(host.proposal(p.id)!.again).toMatchObject({ state: "dead", why: "Airwallex holds one" });
  });

  it("a finding repeated twice keeps the time it was first found", async () => {
    const c = company(), p = await waitingForCfo(c), T = [1, 2, 3, 4, 5].map((h) => new Date(Date.UTC(2026, 11, 22, h)));
    await neverBegan(c, p);
    recordBlocked(c.db, p.id, "a file exists", T[0], "filed_at_own_bank");
    for (const n of [1, 3]) { recordBlocked(c.db, p.id, "EUR would now drop under its floor", T[n]); recordBlocked(c.db, p.id, "the look-up gave no answer", T[n + 1], "payment_unchecked"); }
    const repeated = (c.db.prepare("SELECT ts, payload_json FROM audit_log WHERE event = 'execution.blocked' ORDER BY seq").all() as { ts: string; payload_json: string }[]).map((r) => ({ ts: r.ts, ...(JSON.parse(r.payload_json) as { first_found?: string }) })).filter((r) => r.first_found);
    expect(repeated.map((r) => [r.ts, r.first_found])).toEqual([[T[2]!.toISOString(), T[0]!.toISOString()], [T[4]!.toISOString(), T[0]!.toISOString()]]);
  });

  it("another payment of the invoice exists, or a possible tamper: dead before its time, after it, and once marked expired; never payable again", async () => {
    for (const check of ["already_paid", "payout_underway", "filed_at_own_bank", "paid_before_restore", "terms_changed", "unsigned", "ledger_tampered", "notary_tampered"]) {
      const c = company();
      const p = await waitingForCfo(c);
      const { host } = await neverBegan(c, p);
      recordBlocked(c.db, p.id, "the refusal's own words", new Date(), check);
      const dead = { state: "dead", by: "person", check, why: "the refusal's own words" };
      expect(host.proposal(p.id)!.again, check).toEqual(dead);
      const was = Date.now();
      vi.setSystemTime(was + 20 * 86_400_000);
      try {
        expect(host.proposal(p.id)!.again, `${check}, past its time`).toEqual(dead);
        const r = await host.retry(p.id);
        expect(r, check).toMatchObject({ status: "nothing_to_retry", settled: null, message: expect.stringMatching(/do not pay the invoice again/) });
        expect(statusOf(c.db, p.id)).toBe("EXPIRED");
        expect(host.proposal(p.id)!.again, `${check}, expired`).toEqual(dead);
        expect((await host.retry(p.id)).message).toMatch(/do not pay the invoice again/);
      } finally { vi.setSystemTime(was); }
      expect(count(c.db, "SELECT COUNT(*) AS n FROM transfers")).toBe(0);
    }
  });

  it("held by Sentinel Guard: a retry is refused while the hold stands, and pays once when a person lifts it", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    const { host, bank } = await neverBegan(c, p);
    expect((await host.guardHold({ proposal_id: p.id, on: true, by: "purser-guard" })).ok).toBe(true);
    for (let n = 0; n < 2; n++) expect((await host.retry(p.id)).settled?.error).toMatch(/held by Sentinel Guard/);
    expect((await host.resume()).resumed).toEqual([]);
    expect(bank.transfers).toHaveLength(0);
    expect(count(c.db, "SELECT COUNT(*) AS n FROM transfers")).toBe(0);
    await host.guardHold({ proposal_id: p.id, on: false, by: "Test CFO" });
    expect(await host.retry(p.id)).toMatchObject({ status: "retried", settled: { transfer_status: "PAID" } });
    expect(bank.transfers).toHaveLength(1);
  });

  it("a line of a signed batch is never run alone: the batch's own retry pays every line once", async () => {
    const c = company();
    await c.host.seed();
    const one = await c.host.upload({ bytes: await pdfOf(EN), filename: "bergtex-BTX-2026-21.pdf" });
    const start = await c.host.passkeyStart();
    await c.host.passkeyFinish({ code: start.code, credential: c.phone.register({ challenge: start.challenge, origin: ORIGIN, rpId: RP }), label: "Test CFO" });
    const two = await c.host.upload({ bytes: await pdfOf(SECOND), filename: "bergtex-BTX-2026-22.pdf" });
    const out = await c.host.proposeBatch([one.invoice!.id, two.invoice!.id]);
    if (!out.ok) throw new Error(out.reason);
    expect(out.planned).toHaveLength(2);
    const { host, bank } = await neverBegan(c, out.proposal);
    for (const line of out.planned) {
      expect((await host.retry(line.proposal_id)).status).toBe("nothing_to_retry");
      expect(host.proposal(line.proposal_id)!.again).toBeUndefined();
    }
    expect(bank.transfers).toHaveLength(0);
    expect(await host.retry(out.proposal.id)).toMatchObject({ status: "retried" });
    expect(bank.transfers).toHaveLength(2);
    for (const id of [out.proposal.id, ...out.planned.map((l) => l.proposal_id)]) expect((await host.retry(id)).status, id).toBe("nothing_to_retry");
    expect(bank.transfers).toHaveLength(2);
  });

  it("while paying, its payout row written and the bank not yet asked: stuck EXECUTING in the engine today, nothing paid; the runner's resume pays it once", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    // The ledger as it stands at the instant the process dies, right after the payout row is written (an outbox entry).
    let image: Buffer | null = null;
    chaos.at = (point) => { if (point === "transfer:after-insert") { image = c.db.serialize(); throw new Error("killed"); } };
    await c.host.approve(faceId(c, p));
    chaos.at = null;
    expect(image).not.toBeNull();
    const ledger = new Database(image!) as unknown as DB;
    ledger.pragma("foreign_keys = ON");
    expect(statusOf(ledger, p.id)).toBe("EXECUTING");
    expect(ledger.prepare("SELECT status, transfer_id FROM transfers").all()).toEqual([{ status: "SUBMITTING", transfer_id: null }]);

    const after = c.hostOver(ledger);
    expect(after.bank.transfers).toHaveLength(0);
    expect(await after.host.retry(p.id)).toEqual({ status: "nothing_to_retry", message: `${p.id} is EXECUTING: there is nothing to try again; it may have reached the bank; Purser is looking it up. Do not pay it by hand`, settled: null });
    expect(await after.host.approve(faceId(c, p))).toEqual({ status: "already", message: `${p.id} is already EXECUTING`, settled: null });
    expect(after.bank.transfers).toHaveLength(0);

    // The runner's restart path: the payout looked up by its request id first, then sent once.
    const resumed = await resumeInterrupted(ledger, (d, id) => execute(d, id, undefined, undefined, { rail: after.bank, sim: after.bank }));
    expect(resumed).toEqual([{ id: p.id, outcome: "EXECUTED" }]);
    expect(after.bank.transfers).toHaveLength(1);
    expect(ledger.prepare("SELECT status FROM transfers").all()).toEqual([{ status: "PAID" }]);
    // And once more (a second restart): nothing is left to resume, nothing is sent again.
    expect(await resumeInterrupted(ledger, (d, id) => execute(d, id, undefined, undefined, { rail: after.bank, sim: after.bank }))).toEqual([]);
    expect(after.bank.transfers).toHaveLength(1);
  });

  it("while paying, and the bank's list is not filtered by the request id: that is no answer, so nothing is sent; once it is, paid once", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    let image: Buffer | null = null;
    chaos.at = (point) => { if (point === "transfer:after-insert") { image = c.db.serialize(); throw new Error("killed"); } };
    await c.host.approve(faceId(c, p));
    chaos.at = null;
    const ledger = new Database(image!) as unknown as DB;
    ledger.pragma("foreign_keys = ON");
    const after = c.hostOver(ledger);
    // The strict look-up refuses such a list (src/airwallex/adapter.ts onlyRequestId); the loose one reads "nothing there" from it.
    const loose = after.bank.findTransferByRequestId.bind(after.bank), strict = after.bank.findTransferByRequestIdStrict.bind(after.bank);
    after.bank.findTransferByRequestId = async () => undefined;
    after.bank.findTransferByRequestIdStrict = async () => { throw new Error("Airwallex's transfer list was not filtered by the request_id"); };
    expect((await after.host.resume()).resumed.filter((r) => r.outcome === "EXECUTED")).toEqual([]);
    expect(after.bank.transfers).toHaveLength(0);
    expect(ledger.prepare("SELECT status, transfer_id FROM transfers").all()).toEqual([{ status: "SUBMITTING", transfer_id: null }]);
    Object.assign(after.bank, { findTransferByRequestId: loose, findTransferByRequestIdStrict: strict });
    expect(await after.host.retry(p.id)).toMatchObject({ status: "retried", settled: { transfer_status: "PAID" } });
    expect(after.bank.transfers).toHaveLength(1);
  });
});

describe("5 and 9. two signatures at once, with no queue in front (the runner's assertion path on its own)", () => {
  const T0 = new Date("2026-10-30T14:00:00Z");
  const KRP = "kit11.example.workers.dev";
  const KORIGIN = `https://${KRP}`;
  let n = 0;
  async function ledgerWithPasskey() {
    const auth = new FakeAuthenticator();
    const db = openDb(":memory:");
    const { window, code } = openEnrolment(db, { rpId: KRP, origin: KORIGIN }, T0);
    const credential = auth.register({ challenge: window.challenge, origin: KORIGIN, rpId: KRP });
    await processRegistration(db, { ticket: "reg", kind: "registration", proposal_id: null, body: JSON.stringify({ code, credential }), received_at: T0.toISOString() }, { label: "cfo" }, T0);
    confirmPasskey(db, fingerprintOf(auth.spkiSha256), T0);
    const terms: Terms = { schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: "P-0001", expires_at: "2026-10-30T14:10:00Z", total: "0.60" };
    createProposal(db, { terms, createdBy: "support" }, T0);
    return { db, auth, hash: termsHash(terms) };
  }
  const sign = (auth: FakeAuthenticator, hash: string, counter = ++n) => auth.sign({ challenge: challengeFor(hash), origin: KORIGIN, rpId: KRP, counter });
  const submit = (db: DB, hash: string, credential: AuthenticationResponseJSON) =>
    processAssertion(db, { ticket: `t-${++n}`, kind: "assertion", proposal_id: "P-0001", body: JSON.stringify({ proposal_id: "P-0001", terms_sha256: hash, credential }), received_at: T0.toISOString() }, T0);

  it("two tabs or two devices, each with its own Face ID: one approval; the other is refused by the guarded transition", async () => {
    const { db, auth, hash } = await ledgerWithPasskey();
    // A synced passkey (an iPhone's) does not count: 0 both times. With a counting key the first to be checked decides which
    // refusal the other meets (27 Dec 2026, seen once in CI): one approval either way.
    const outs = await Promise.all([submit(db, hash, sign(auth, hash, 0)), submit(db, hash, sign(auth, hash, 0))]);
    expect(outs.map((o) => o.status).sort()).toEqual(["approved", "refused"]);
    expect(outs.find((o) => o.status === "refused")!.message).toBe("P-0001 is APPROVED, not waiting for approval");
    expect(count(db, "SELECT COUNT(*) AS n FROM approvals")).toBe(1);
    expect(count(db, "SELECT COUNT(*) AS n FROM passkey_assertions")).toBe(1);
    expect(count(db, "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'proposal.approved'")).toBe(1);
  });

  it("a key that counts its signatures: once the later one approved, the earlier one is told so, and nothing is approved twice", async () => {
    const { db, auth, hash } = await ledgerWithPasskey();
    const first = sign(auth, hash, 41), second = sign(auth, hash, 42);
    expect((await submit(db, hash, second)).status).toBe("approved");
    expect(await submit(db, hash, first)).toMatchObject({ status: "already" });
    expect(count(db, "SELECT COUNT(*) AS n FROM approvals")).toBe(1);
    expect(count(db, "SELECT COUNT(*) AS n FROM passkey_assertions")).toBe(1);
  });

  it("the same signature twice at once (a resend racing the first): one approval, one stored signature", async () => {
    const { db, auth, hash } = await ledgerWithPasskey();
    const sig = sign(auth, hash);
    const outs = await Promise.all([submit(db, hash, sig), submit(db, hash, sig)]);
    expect(outs.filter((o) => o.status === "approved")).toHaveLength(1);
    expect(outs.filter((o) => o.status !== "approved").map((o) => o.status)).toEqual(["refused"]);
    expect(count(db, "SELECT COUNT(*) AS n FROM approvals")).toBe(1);
    expect(count(db, "SELECT COUNT(*) AS n FROM passkey_assertions")).toBe(1);
    // Sent a third time, afterwards: answered with what came of it.
    expect(await submit(db, hash, sig)).toMatchObject({ status: "already", ack: "approved" });
  });

  it("the approval is spent in one transaction: the guarded status change, the one approval row per proposal, the signature stored once", () => {
    const db = openDb(":memory:");
    const idx = (table: string) => (db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`).get(table) as { sql: string }).sql;
    expect(idx("approvals")).toMatch(/proposal_id TEXT NOT NULL UNIQUE/);
    expect(idx("passkey_assertions")).toMatch(/assertion_sha256 TEXT PRIMARY KEY/);
    expect(idx("transfers")).toMatch(/request_id TEXT PRIMARY KEY/);
    expect(db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'one_live_transfer_per_invoice'").get()).toBeTruthy();
  });
});

/** The reconciliation's view of the stand-in bank, as the runner's hourly reconciliation reads Airwallex. */
const bankSources = (bank: ReturnType<typeof standInBank>) => ({
  transfer: async (id: string) => { const t = await bank.getTransfer(id); return { status: t.status, amountCents: t.amountCents, currency: t.currency }; },
  transferByRequestId: async (rid: string) => { const t = await bank.findTransferByRequestId(rid); return t ? { id: t.id, status: t.status, amountCents: t.amountCents, currency: t.currency } : undefined; },
});

describe("10. the bank moved the money and Purser's record missed it", () => {
  it("the process died after the bank made the transfer, before its id was written: the bill cannot be paid again, the webhook and the reconciliation flag it, the resume adopts it; one transfer", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    let image: Buffer | null = null;
    chaos.at = (point) => { if (point === "transfer:after-create") { image = c.db.serialize(); throw new Error("killed"); } };
    await c.host.approve(faceId(c, p));
    chaos.at = null;
    // At the bank: the transfer exists (the bank keeps it). In the ledger as it was at the crash: a payout row SUBMITTING
    // under its request id, no transfer id, the proposal EXECUTING.
    expect(c.bank.transfers).toHaveLength(1);
    const ledger = new Database(image!) as unknown as DB;
    ledger.pragma("foreign_keys = ON");
    const row = ledger.prepare("SELECT request_id, invoice_no, status, transfer_id FROM transfers").get() as { request_id: string; invoice_no: string; status: string; transfer_id: string | null };
    expect(row).toMatchObject({ status: "SUBMITTING", transfer_id: null });
    expect(row.request_id).toBe(c.bank.transfers[0]!.requestId);
    expect(statusOf(ledger, p.id)).toBe("EXECUTING");
    const after = c.hostOver(ledger, c.bank);

    // Meanwhile the bill cannot be paid a second time: not by the engine, not by a second payout row.
    expect((await after.host.propose("AP-0001")).ok).toBe(false);
    expect(() => ledger.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES ('00000000-0000-5000-8000-000000000000', ?, '1850.00', 'EUR', 'SWIFT', '0', 'SUBMITTING', 'x', 'now')").run(row.invoice_no))
      .toThrow(/UNIQUE|one live payout/);
    // The follow-up reads only payouts with a transfer id: this one stays as it is, and nothing is sent.
    await after.host.sync();
    expect(c.bank.transfers).toHaveLength(1);
    // The bank's webhook for it is a payout Purser did not make (matched by transfer id): a disagreement, an alarm; it changes nothing.
    const said = checkEvent(ledger, "payout.transfer.paid", { id: c.bank.transfers[0]!.id, transfer_amount: 1850, transfer_currency: "EUR" });
    expect(said).toMatchObject({ agrees: false, outcome: expect.stringMatching(/a payout Purser did not make/) });
    expect(recordEvent(ledger, "evt-1", "payout.transfer.paid", said)).toBe(true);
    // The reconciliation looks the SUBMITTING row up by its request id: the transfer there is a difference.
    const rec = await reconcile(ledger, bankSources(c.bank));
    expect(rec.differences).toEqual([expect.objectContaining({ area: "airwallex transfer", ref: row.request_id, ledger: expect.stringMatching(/never answered/) })]);
    // The CFO's close of an unsent row refuses it (its proposal is still executing; test/close-unsent.test.ts: a transfer found refuses too).
    expect(await closeUnsent(ledger, row.request_id, async (rid) => { const t = await c.bank.findTransferByRequestId(rid); return t ? { id: t.id } : undefined; }, { minAgeMinutes: 0 })).toMatchObject({ closed: false });

    // The runner's restart path finds it by request id and adopts it: no second send.
    const resumed = await resumeInterrupted(ledger, (d, id) => execute(d, id, undefined, undefined, { rail: c.bank, sim: c.bank }));
    expect(resumed).toEqual([{ id: p.id, outcome: "EXECUTED" }]);
    expect(c.bank.transfers).toHaveLength(1);
    expect(count(ledger, "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'transfer.adopted'")).toBe(1);
    expect(ledger.prepare("SELECT status, transfer_id FROM transfers").all()).toEqual([{ status: "PAID", transfer_id: c.bank.transfers[0]!.id }]);
    expect((await reconcile(ledger, bankSources(c.bank))).differences).toEqual([]);
  });
});

describe("11. Purser has the payout as PAID and the bank later returned it", () => {
  it("with the bank's webhook lost: the ledger stays PAID and the reconciliation flags it; once a webhook asks, the follow-up records the return; nothing is sent again", async () => {
    const c = company();
    const p = await waitingForCfo(c);
    expect((await c.host.approve(faceId(c, p))).settled).toMatchObject({ transfer_status: "PAID" });
    const tr = c.bank.transfers[0]!;
    // The supplier's bank returns it: the transfer goes from PAID to CANCELLED, with its failure type.
    await c.bank.transitionTransfer(tr.id, "FAILED", "BENEFICIARY_BANK_RETURNED");
    expect((await c.bank.getTransfer(tr.id)).status).toBe("CANCELLED");

    // No webhook: a PAID payout is not read again by the follow-up, so the ledger still says PAID.
    await c.host.sync();
    expect(c.db.prepare("SELECT status FROM transfers").get()).toEqual({ status: "PAID" });
    // The reconciliation compares each transfer's status with the bank's: a difference.
    const rec = await reconcile(c.db, bankSources(c.bank));
    expect(rec.differences).toEqual([expect.objectContaining({ area: "airwallex transfer", ref: tr.id, ledger: "EUR 1850.00, PAID", outside: expect.stringMatching(/CANCELLED/) })]);

    // The webhook arrives after all: it only asks; the next follow-up reads the bank and records the return.
    recordEvent(c.db, "evt-2", "payout.transfer.failed", checkEvent(c.db, "payout.transfer.failed", { id: tr.id, transfer_amount: 1850, transfer_currency: "EUR" }));
    await c.host.sync();
    expect(c.db.prepare("SELECT status FROM transfers").get()).toEqual({ status: "CANCELLED" });
    expect(count(c.db, "SELECT COUNT(*) AS n FROM audit_log WHERE event = ?", RETURNED_EVENT)).toBe(1);
    // Nothing is sent again under the old approval: not by the follow-up, not by a retry, not by another Face ID.
    expect(await c.host.retry(p.id)).toMatchObject({ status: "nothing_to_retry" });
    expect(await c.host.approve(faceId(c, p))).toMatchObject({ status: "already" });
    expect(c.bank.transfers).toHaveLength(1);
  });
});
