// A bill whose request to pay from the company's own bank ran out may be asked again (24 Dec 2026; src/payouts/ownBank.ts),
// also when a person corrected it meanwhile or it shows no due date, so its terms differ from the ones that ran out. Only
// while nothing of it can still be paid: one that waits, was signed or refused, or has a file or any payout on record keeps
// the ledger's row as it is, and nothing is planned from other terms.
import { beforeEach, describe, expect, it } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import { holdAsked } from "../src/ap/holdClearance.js";
import { clearReasons } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { setOwnAccount } from "../src/payouts/ownBank.js";
import { decide } from "../src/policy/approvals.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

const NO_DUE = EN.split("\n").filter((l) => !/due date|pay by|payable by/i.test(l)).join("\n"), DAY = 86_400_000;
const reader: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
let db: DB, host: EngineHost, clock: Date;
beforeEach(async () => {
  db = permitTypedApprovals(openDb(":memory:")); clock = new Date();
  const docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha: string, b: Uint8Array) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p: string) => docs.get(p)! } as never);
  let kept: string | null = null;
  const bank = standInBank({ load: () => kept, save: (t: string) => { kept = t; } } as never);
  host = new EngineHost({ db, reader, rails: { rail: bank, sim: bank }, afterMoney: () => { kept = bankToText(bank); }, rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Join Co", lang: "en" }, vault: null, feed: null, now: () => clock } as never);
  await host.seed();
  expect(setOwnAccount(db, { name: "Join Co", iban: "BE68539007547034", bic: "GKCCBEBB", by: "u_owner1" }, clock).ok).toBe(true);
});
const later = async (days: number) => { clock = new Date(clock.getTime() + days * DAY); await host.sync(); };
const ask = async (id: string) => await host.propose(id, undefined, "own_bank") as { ok: boolean; proposal?: { id: string }; reason?: string };
const kept = () => db.prepare("SELECT amount, due_date, status FROM invoices").all();
const clear = (id: string) => clearReasons(db, {} as never, id, { by: "u_owner1", actor: "human", note: "compared both with the delivery notes", hold_sha256: holdAsked(apInvoice(db, id)!).hold_sha256 });
async function bill(text: string): Promise<string> {
  const id = (await host.upload({ bytes: await pdfOf(text), filename: "bill.pdf" })).invoice!.id;
  if (apInvoice(db, id)!.status !== "ready") await clear(id);
  expect(apInvoice(db, id)!.status).toBe("ready");
  return id;
}

describe("a bill asked again from the company's own bank", () => {
  it("without a due date: the request that ran out does not bar the next one, and the new terms carry the new day", async () => {
    const id = await bill(NO_DUE), one = await ask(id);
    expect(one).toMatchObject({ ok: true });
    await later(8);
    const two = await ask(id);
    expect(two, two.reason).toMatchObject({ ok: true });
    expect(two.proposal!.id).not.toBe(one.proposal!.id);
    expect(kept()).toEqual([{ amount: "1850.00", due_date: clock.toISOString().slice(0, 10), status: "RECEIVED" }]);
    expect(db.prepare("SELECT status FROM proposals WHERE kind = 'bank_file_payment' AND status = 'PENDING_APPROVAL' AND expires_at > ?").all(clock.toISOString())).toHaveLength(1);
    // What the ledger held before is on record.
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'invoice.terms_replaced'").get()).toEqual({ n: 1 });
  }, 90_000);

  it("with a due date a person corrected: the new terms are the corrected ones", async () => {
    const id = await bill(EN);
    expect((await ask(id)).ok).toBe(true);
    await later(8);
    expect((await host.correctInvoice({ person: "u_owner1", invoice_id: id, fields: { due_date: "2027-01-29" } } as never) as { ok: boolean }).ok).toBe(true);
    if (apInvoice(db, id)!.status !== "ready") await clear(id);
    const two = await ask(id);
    expect(two, two.reason).toMatchObject({ ok: true });
    expect(kept()).toEqual([{ amount: "1850.00", due_date: "2027-01-29", status: "RECEIVED" }]);
  }, 90_000);

  it("refused once the CFO signed the earlier terms, though that request ran out: the ledger's row stays what was signed", async () => {
    const id = await bill(NO_DUE), pid = (await ask(id)).proposal!.id, before = kept();
    const { terms_sha256 } = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(pid) as { terms_sha256: string };
    decide(db, { proposalId: pid, decision: "APPROVED", typedPrefix: terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, clock);
    await later(8);
    expect(db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(pid)).toEqual({ status: "EXPIRED" });
    expect(apInvoice(db, id)!.status).toBe("ready");
    const refused = async (why: string) => {
      const two = await ask(id);
      expect(two.ok, why).toBe(false);
      expect(two.reason, why).toMatch(/an earlier version of this invoice/);
      expect(kept(), why).toEqual(before);
      expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'invoice.terms_replaced'").get(), why).toEqual({ n: 0 });
    };
    await refused("signed");
    // The first of two people signed, and the second never did: signed terms all the same.
    db.prepare("DELETE FROM approvals").run();
    db.prepare("INSERT INTO cosignatures (proposal_id, credential_id, person, approver, terms_sha256, assertion_sha256, created_at) VALUES (?, 'cred-1', 'u_owner1', 'owner', ?, ?, ?)").run(pid, terms_sha256, "a".repeat(64), clock.toISOString());
    await refused("signed by one of two");
  }, 90_000);

  it("refused while anything of it may still be paid or was: the row stays, and nothing is planned from other terms", async () => {
    const id = await bill(NO_DUE), pid = (await ask(id)).proposal!.id, before = kept();
    clock = new Date(clock.getTime() + 8 * DAY);
    const none = async (why: string) => {
      db.prepare("UPDATE ap_invoices SET status = 'ready' WHERE id = ?").run(id);
      expect((await ask(id)).ok, why).toBe(false);
      expect(kept(), why).toEqual(before);
      expect((db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE kind = 'bank_file_payment'").get() as { n: number }).n, why).toBe(1);
    };
    for (const s of ["APPROVED", "EXECUTING", "EXECUTED", "FAILED", "NEEDS_REAPPROVAL", "REJECTED"]) {
      db.prepare("UPDATE proposals SET status = ? WHERE proposal_id = ?").run(s, pid);
      await none(s);
    }
    db.prepare("UPDATE proposals SET status = 'PENDING_APPROVAL', expires_at = ? WHERE proposal_id = ?").run(new Date(clock.getTime() + DAY).toISOString(), pid);
    await none("still waits");
    // The request ran out, but a file was handed out, or a payout was ever written for it.
    db.prepare("UPDATE proposals SET status = 'EXPIRED' WHERE proposal_id = ?").run(pid);
    for (const s of ["FILED", "SUBMITTING", "CANCELLED"]) {
      db.prepare("DELETE FROM transfers").run();
      db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) SELECT 'r-1', invoice_no, amount, currency, 'BANK_FILE', 'EUR 0.00', ?, ?, ? FROM invoices").run(s, "a".repeat(64), clock.toISOString());
      await none(`a payout ${s}`);
    }
  }, 90_000);
});
