// A half-finished request for a new supplier keeps nobody waiting (24 December): it ends with the invoice it was asked
// for from; what a person checked last is what the CFO signs; and "the bank did not answer" is asked again.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedTreasury } from "../src/agents/euroBill.js";
import { FakePayeeNames, runNameCheck } from "../src/airwallex/payeeName.js";
import { ingestDocument, type InboxDeps } from "../src/ap/inbox.js";
import { rejectApInvoice } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { setStatus } from "../src/ap/store.js";
import { checkThenProposePayeeAdd, proposePayeeAdd, recordPayeeAddVerification, requestPayeeAdd, requestPayeeAddForInvoice } from "../src/ap/vendors.js";
import { SANCTIONS_SCHEMA } from "../src/compliance/sanctions/list.js";
import { useSanctionsList } from "../src/compliance/sanctions/screen.js";
import { openDb, type DB } from "../src/db/open.js";
import { addSupplierContact } from "../src/policy/callbackVerify.js";
import { DE } from "./fakes/apInvoices.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { pdfOf } from "./fakes/pdf.js";

const now = new Date();
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
const VENDOR = "Lagerhaus Nord GmbH", IBAN = "DE75512108001245126199";
const PRINTED = "+49 40 5550 1234";
const FIRST = { by: "A", how: "called them on the number in our 2025 framework contract", actor: "human" as const, address: { street: "Hafenstrasse 9", city: "Hamburg", postcode: "20457" } };
const SECOND = { ...FIRST, by: "B", how: "called again on the same contract number; they moved in May", address: { street: "Kaiweg 1", city: "Bremen", postcode: "28195" } };

let dir: string, db: DB, deps: InboxDeps;
beforeEach(async () => {
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "payee-add-stuck-"));
  db = openDb(":memory:");
  const awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  deps = { dir, reader: parserOnly, now: () => now };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function bill(): Promise<string> {
  const out = await ingestDocument(db, deps, { bytes: await pdfOf(DE), filename: "invoice.pdf", source: "upload" });
  if (out.kind !== "invoice") throw new Error(out.kind);
  expect(out.invoice.status).toBe("needs_vendor");
  return out.invoice.id;
}
const add = (id: string) => db.prepare("SELECT status, proposal_id, verification_json FROM payee_adds WHERE add_id = ?").get(id) as { status: string; proposal_id: string | null; verification_json: string | null };
const rows = (event: string) => (db.prepare("SELECT payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { payload_json: string }[]).map((r) => JSON.parse(r.payload_json) as Record<string, unknown>);
const again = (source: string | null) => requestPayeeAdd(db, { vendor: VENDOR, iban: IBAN, bic: "", source }, "human", now);
/** Another process files request `id` for the CFO just before this one runs a statement that starts with `sql`. */
function filedJustBefore(sql: string, id: string): void {
  const real = db.prepare.bind(db);
  let done = false;
  db.prepare = ((q: string) => {
    if (q.startsWith(sql) && !done) { done = true; real("UPDATE payee_adds SET status = 'PROPOSED' WHERE add_id = ?").run(id); }
    return real(q);
  }) as typeof db.prepare;
}
const names = () => Object.assign(new FakePayeeNames(), { confirmAll: true });

describe("a request and the invoice it was asked for from", () => {
  it.each([false, true])("ends when that invoice is rejected, verified or not, and the supplier may be asked for again (verified: %s)", async (verified) => {
    const id = await bill(), a = requestPayeeAddForInvoice(db, id, "human", now).add_id;
    if (verified) recordPayeeAddVerification(db, a, FIRST, now);
    await rejectApInvoice(db, id, "not ours", {}, now);
    expect(add(a).status).toBe("CLOSED");
    expect(rows("payee.add_closed")).toEqual([expect.objectContaining({ vendor: VENDOR, invoice_id: id, was: verified ? "verified" : "requested" })]);
    expect(again(null).status).toBe("REQUESTED");
  });

  it("one left by an invoice closed before this rule gives way; one whose invoice still waits does not", async () => {
    const id = await bill(), a = requestPayeeAddForInvoice(db, id, "human", now).add_id;
    expect(() => again(null)).toThrow(/already requested/);
    db.prepare("UPDATE ap_invoices SET status = 'rejected' WHERE id = ?").run(id);
    expect(again(null).status).toBe("REQUESTED");
    expect(add(a).status).toBe("CLOSED");
  });

  it("refused: one that is filed for the CFO stays, whatever happens to the invoice", async () => {
    const id = await bill(), a = requestPayeeAddForInvoice(db, id, "human", now).add_id;
    recordPayeeAddVerification(db, a, FIRST, now);
    await checkThenProposePayeeAdd(db, names(), a, "human", now);
    setStatus(db, id, "rejected", "human", { reason: "not ours" }, now);
    expect(add(a).status).toBe("PROPOSED");
    expect(() => again(null)).toThrow(/already requested/);
  });

  it("refused: one that another process files for the CFO at that moment stays too, and no log row says it was closed", async () => {
    const id = await bill(), a = requestPayeeAddForInvoice(db, id, "human", now).add_id;
    db.prepare("UPDATE ap_invoices SET status = 'rejected' WHERE id = ?").run(id);
    filedJustBefore("UPDATE payee_adds SET status = 'CLOSED'", a);
    expect(() => again(null)).toThrow(/already requested/);
    expect(add(a).status).toBe("PROPOSED");
    expect(rows("payee.add_closed")).toEqual([]);
  });

  it("refused: a phone number the closed invoice printed, also for the request that replaces it and once it was added as a contact", async () => {
    const id = await bill(), a = requestPayeeAddForInvoice(db, id, "human", now).add_id;
    const how = `called them on ${PRINTED}, the number we have for them`;
    db.prepare("UPDATE ap_invoices SET review_note = ? WHERE id = ?").run(`Tel ${PRINTED}`, id);
    expect(() => recordPayeeAddVerification(db, a, { ...FIRST, how }, now)).toThrow(/appears in the document/);
    setStatus(db, id, "rejected", "human", { reason: "not ours" }, now);
    const later = new Date(now.getTime() + 60_000);
    addSupplierContact(db, { vendor: VENDOR, kind: "phone", value: PRINTED, source: "contract" }, "human", later);
    const b = requestPayeeAdd(db, { vendor: VENDOR, iban: IBAN, bic: "", source: null }, "human", new Date(now.getTime() + 120_000)).add_id;
    expect(() => recordPayeeAddVerification(db, b, { ...FIRST, how }, new Date(now.getTime() + 180_000))).toThrow(/appears in the document/);
    expect(add(b).status).toBe("REQUESTED");
    expect(recordPayeeAddVerification(db, b, FIRST, new Date(now.getTime() + 180_000)).status).toBe("VERIFIED");
  });
});

describe("checked a second time", () => {
  it("the latest address and call are what the CFO signs, and the audit log keeps the first", async () => {
    const a = requestPayeeAddForInvoice(db, await bill(), "human", now).add_id;
    recordPayeeAddVerification(db, a, FIRST, now);
    recordPayeeAddVerification(db, a, SECOND, now);
    const p = await checkThenProposePayeeAdd(db, names(), a, "human", now);
    expect(p.terms_json).toContain("Kaiweg 1");
    expect(p.terms_json).not.toContain("Hafenstrasse 9");
    expect(rows("payee.add_verified").map((r) => (r.replaces as { by: string } | undefined)?.by)).toEqual([undefined, "A"]);
    // An address is a person's for a sole trader, and that log is never erased.
    expect(JSON.stringify(rows("payee.add_verified"))).not.toMatch(/Hafenstrasse|Kaiweg/);
  });

  it("refused, and not said to be recorded: a second word while another process files the first for the CFO", async () => {
    const a = requestPayeeAddForInvoice(db, await bill(), "human", now).add_id;
    recordPayeeAddVerification(db, a, FIRST, now);
    filedJustBefore("UPDATE payee_adds SET status = 'VERIFIED'", a);
    expect(() => recordPayeeAddVerification(db, a, SECOND, now)).toThrow(/nothing was recorded/);
    expect(JSON.parse(add(a).verification_json!)).toMatchObject({ by: "A" });
    expect(rows("payee.add_verified")).toHaveLength(1);
  });

  it("refused: once it is filed, by anyone but a person, or a second word that says nothing", async () => {
    const a = requestPayeeAddForInvoice(db, await bill(), "human", now).add_id;
    recordPayeeAddVerification(db, a, FIRST, now);
    expect(() => recordPayeeAddVerification(db, a, { ...SECOND, actor: "treasury" }, now)).toThrow(/only a person/);
    expect(() => recordPayeeAddVerification(db, a, { ...SECOND, how: "ok" }, now)).toThrow(/how it was verified/);
    const p = await checkThenProposePayeeAdd(db, names(), a, "human", now);
    expect(() => recordPayeeAddVerification(db, a, SECOND, now)).toThrow(/not waiting for verification/);
    expect(JSON.parse(add(a).verification_json!)).toMatchObject({ by: "A" });
    expect((db.prepare("SELECT terms_sha256 AS s FROM proposals WHERE proposal_id = ?").get(p.proposal_id) as { s: string }).s).toBe(p.terms_sha256);
  });
});

describe("the supplier's bank", () => {
  it("did not answer: nothing is filed, and the next try asks again", async () => {
    const a = requestPayeeAddForInvoice(db, await bill(), "human", now).add_id, bank = names();
    recordPayeeAddVerification(db, a, FIRST, now);
    bank.nextCode = "EXTERNAL_SERVICE_UNAVAILABLE";
    await expect(checkThenProposePayeeAdd(db, bank, a, "human", now)).rejects.toThrow(/did not answer/);
    expect((await checkThenProposePayeeAdd(db, bank, a, "human", now)).status).toBe("PENDING_APPROVAL");
    expect(bank.calls).toBe(2);
  });

  it("refused: an answer that the name does not match counts for the day, and is not asked away", async () => {
    const a = requestPayeeAddForInvoice(db, await bill(), "human", now).add_id, bank = names();
    recordPayeeAddVerification(db, a, FIRST, now);
    bank.accounts.set(IBAN, { name: "Someone Else BV", entity: "COMPANY", bank: "x" });
    await expect(checkThenProposePayeeAdd(db, bank, a, "human", now)).rejects.toThrow(/not as/);
    bank.accounts.clear();
    await expect(checkThenProposePayeeAdd(db, bank, a, "human", now)).rejects.toThrow(/not as/);
    expect(bank.calls).toBe(1);
  });

  it.each(["EXTERNAL_SERVICE_UNAVAILABLE", "CANNOT_VERIFY"])("refused: two tries at once, one hears that the name does not match and the other %s: the mismatch stands", async (code) => {
    const a = requestPayeeAddForInvoice(db, await bill(), "human", now).add_id, bank = names(), slow = names();
    recordPayeeAddVerification(db, a, FIRST, now);
    let answer!: () => void;
    slow.verifyAccount = () => new Promise((r) => { answer = () => r({ code, match: null, resolvedName: null, resolvedBank: null }); });
    const late = checkThenProposePayeeAdd(db, slow, a, "human", now);
    await expect.poll(() => typeof answer).toBe("function");
    bank.accounts.set(IBAN, { name: "Someone Else BV", entity: "COMPANY", bank: "x" });
    await expect(checkThenProposePayeeAdd(db, bank, a, "human", now)).rejects.toThrow(/not as/);
    answer();
    await expect(late).rejects.toThrow(/not as/);
    bank.accounts.clear();
    bank.nextCode = "CANNOT_VERIFY";
    await expect(checkThenProposePayeeAdd(db, bank, a, "human", now)).rejects.toThrow(/not as/);
    expect(add(a).proposal_id).toBeNull();
  });
});

describe("filed for the CFO at the moment that something else happens", () => {
  /** Runs `act` once the request was read, just before it is filed, as another process would. */
  const before = (act: (run: (sql: string, ...v: string[]) => void) => void) => {
    const real = db.transaction.bind(db);
    let done = false, calls = 0;
    // The first transaction closes requests whose time ran out, before the read; the second files this one.
    db.transaction = ((f: () => unknown) => {
      if (++calls > 1 && !done) { done = true; act((sql, ...v) => { db.prepare(sql).run(...v); }); }
      return real(f);
    }) as typeof db.transaction;
  };
  const checked = async () => {
    const a = requestPayeeAddForInvoice(db, await bill(), "human", now).add_id;
    recordPayeeAddVerification(db, a, FIRST, now);
    await runNameCheck(db, names(), { name: VENDOR, entity: "COMPANY", country: "DE", currency: "EUR", iban: IBAN, accountKey: IBAN }, "human", now);
    return a;
  };
  const proposals = () => (db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE kind = 'payee_add'").get() as { n: number }).n;

  it("refused: checked again meanwhile, so the first address is not what the CFO is asked to sign", async () => {
    const a = await checked();
    before((run) => run("UPDATE payee_adds SET verification_json = ? WHERE add_id = ?", JSON.stringify({ ...SECOND, at: now.toISOString() }), a));
    expect(() => proposePayeeAdd(db, a, "human", now)).toThrow(/nothing was proposed/);
    expect(proposals()).toBe(0);
    expect(add(a).proposal_id).toBeNull();
  });

  it("refused: closed meanwhile, and it stays closed", async () => {
    const a = await checked();
    before((run) => run("UPDATE payee_adds SET status = 'CLOSED' WHERE add_id = ?", a));
    expect(() => proposePayeeAdd(db, a, "human", now)).toThrow(/nothing was proposed/);
    expect(proposals()).toBe(0);
    expect(add(a)).toMatchObject({ status: "CLOSED", proposal_id: null });
  });

  it("nothing in between: filed once", async () => {
    const a = await checked(), p = proposePayeeAdd(db, a, "human", now);
    expect(add(a)).toMatchObject({ status: "PROPOSED", proposal_id: p.proposal_id });
    expect(proposals()).toBe(1);
  });
});

it("refused: a phone number the closed invoice printed, also when the supplier's name is spelled otherwise for the same account", async () => {
  const id = await bill();
  requestPayeeAddForInvoice(db, id, "human", now);
  db.prepare("UPDATE ap_invoices SET review_note = ? WHERE id = ?").run(`Tel ${PRINTED}`, id);
  setStatus(db, id, "rejected", "human", { reason: "not ours" }, now);
  const b = requestPayeeAdd(db, { vendor: "Lagerhaus Nord GmbH.", iban: IBAN, bic: "", source: null }, "human", new Date(now.getTime() + 60_000)).add_id;
  expect(() => recordPayeeAddVerification(db, b, { ...FIRST, how: `called them on ${PRINTED}, the number we have for them` }, new Date(now.getTime() + 90_000))).toThrow();
  expect(add(b).status).toBe("REQUESTED");
});

it("refused: a phone number the closed invoice printed, also for an account without an IBAN under another spelling of the name", async () => {
  const id = await bill();
  const us = (vendor: string, source: string | null, at: number) => requestPayeeAdd(db, { vendor, source, bank: { country: "US", currency: "USD", accountName: vendor, accountNumber: "50001121", routingType: "aba", routingValue: "021000021" } }, "human", new Date(now.getTime() + at)).add_id;
  const a = us("Hudson Paper Inc", id, 0);
  db.prepare("UPDATE ap_invoices SET review_note = ? WHERE id = ?").run(`Tel ${PRINTED}`, id);
  db.prepare("UPDATE payee_adds SET status = 'CLOSED' WHERE add_id = ?").run(a);
  const b = us("Hudson Paper Inc.", null, 60_000);
  expect(() => recordPayeeAddVerification(db, b, { ...FIRST, how: `called them on ${PRINTED}, the number we have for them` }, new Date(now.getTime() + 90_000))).toThrow(/nothing was recorded/);
  expect(add(b).status).toBe("REQUESTED");
});

it("refused: the same for a closed request from before requests kept their bank details, for a British account", async () => {
  const id = await bill(), GB = "GB33BUKB20201555555555";
  const ask = (vendor: string, source: string | null, at: number) => requestPayeeAdd(db, { vendor, iban: GB, bic: "", source }, "human", new Date(now.getTime() + at)).add_id;
  const a = ask("Harbour Paper Ltd", id, 0);
  db.prepare("UPDATE ap_invoices SET review_note = ? WHERE id = ?").run(`Tel ${PRINTED}`, id);
  db.prepare("UPDATE payee_adds SET status = 'CLOSED', details_json = NULL WHERE add_id = ?").run(a);
  const b = ask("Harbour Paper Limited", null, 60_000);
  expect(() => recordPayeeAddVerification(db, b, { ...FIRST, how: `called them on ${PRINTED}, the number we have for them` }, new Date(now.getTime() + 90_000))).toThrow(/nothing was recorded/);
  expect(add(b).status).toBe("REQUESTED");
});

it("an old closed request whose account has no route any more keeps no other supplier waiting", () => {
  const old = requestPayeeAdd(db, { vendor: "Gone Ltd", iban: IBAN, bic: "", source: null }, "human", now).add_id;
  db.prepare("UPDATE payee_adds SET status = 'CLOSED', details_json = NULL, iban = 'XX00 NOT AN ACCOUNT' WHERE add_id = ?").run(old);
  const b = again(null).add_id;
  recordPayeeAddVerification(db, b, FIRST, new Date(now.getTime() + 1_000));
  expect(add(b).status).toBe("VERIFIED");
});

it("refused: a supplier on a sanctions list, and the record of that refusal stays", async () => {
  const at = now.toISOString();
  // A made-up name that is on no real list.
  useSanctionsList({ schema: SANCTIONS_SCHEMA, version: "EU fixture (new supplier)", built_at: at,
    sources: [{ list: "EU", url: "https://example.test/eu.xml", generated_at: at, fetched_at: at, sha256: "0".repeat(64), bytes: 1, entries: 1 }],
    entries: [{ id: "EU.9001.01", list: "EU", type: "entity", names: ["Zarnovia Heavy Industries LLC"], countries: [] }] });
  try {
    const a = requestPayeeAdd(db, { vendor: "Zarnovia Heavy Industries GmbH", iban: IBAN, bic: "", source: null }, "human", now).add_id;
    recordPayeeAddVerification(db, a, FIRST, now);
    const n = () => (db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event LIKE 'sanctions%'").get() as { n: number }).n, was = n();
    await expect(checkThenProposePayeeAdd(db, names(), a, "human", now)).rejects.toThrow(/sanctions/);
    expect(n()).toBeGreaterThan(was);
    expect(add(a)).toMatchObject({ status: "VERIFIED", proposal_id: null });
  } finally { useSanctionsList(null); }
});
