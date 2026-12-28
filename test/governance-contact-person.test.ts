// A supplier's contact person: their own data out, and their erasure (22 Dec 2026, governance;
// src/policy/callbackVerify.ts contactPerson, eraseContactPerson; the engine's routes). The refusals first: a key, a
// CFO, an owner without a fresh passkey, another company; and a contact a signed call-back names is kept, with the
// reason, because its outcome covers the hash of that number and the execution guard checks it again before every
// payment to that account. Then: export, and erasure in place (no contact id is ever given twice). No network.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb } from "../src/db/open.js";
import { addSupplierContact, contactPerson, eraseContactPerson } from "../src/policy/callbackVerify.js";
import { ADMIN_TOKEN, addPerson, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";
import type { DB } from "../src/db/open.js";

/** An invoice as the engine keeps it, with this reading: every required column filled, the document check off. */
function invoiceReading(db: DB, id: string, reading: string): void {
  db.pragma("foreign_keys = OFF");
  const cols = (db.prepare("PRAGMA table_info(ap_invoices)").all() as { name: string; notnull: number; dflt_value: unknown; pk: number }[]).filter((c) => c.notnull || c.pk);
  const val = (n: string) => n === "id" ? id : n === "doc_kind" ? "invoice" : n === "status" ? "ready" : n === "reading_json" ? reading : n === "findings_json" ? "[]" : n === "doc_sha256" ? id.padEnd(64, "0") : "x";
  db.prepare(`INSERT INTO ap_invoices (${cols.map((c) => c.name).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(...cols.map((c) => val(c.name)));
  db.pragma("foreign_keys = ON");
}

const PHONE = "+31 113 555 0142";

describe("in the engine: a contact a call-back names is kept", () => {
  it("refused with the reason while a call-back names them; erased in place otherwise, at every supplier with that number", () => {
    const db = openDb(":memory:");
    const a = addSupplierContact(db, { vendor: "Zeeland Verpakkingen B.V.", kind: "phone", value: PHONE, source: "contract", sourceRef: "framework 2025" }, "human");
    const b = addSupplierContact(db, { vendor: "Kustwerk Logistiek B.V.", kind: "phone", value: "0113-5550142", source: "contract", sourceRef: null }, "human");
    const other = addSupplierContact(db, { vendor: "Kustwerk Logistiek B.V.", kind: "email", value: "finance@kustwerk.test", source: "contract", sourceRef: null }, "human");
    db.prepare("INSERT INTO callback_tasks (task_id, vendor, account_sha256, account_last4, change_ref, requested_at, contact_id, opened_by, opened_at, status) VALUES ('T-0001', ?, ?, '3000', 'C-1', ?, ?, 'u1', ?, 'CONFIRMED')")
      .run(a.vendor, "c".repeat(64), "2026-12-01T00:00:00Z", a.contact_id, "2026-12-01T00:00:00Z");
    expect(contactPerson(db, b.contact_id)!.contacts.map((x) => x.contact_id)).toEqual([a.contact_id, b.contact_id]);
    const refused = eraseContactPerson(db, b.contact_id, "u_owner");
    expect(refused).toMatchObject({ ok: false, code: "kept", reason: expect.stringMatching(/^kept: a call-back names this contact \(T-0001\); its outcome, signed with a passkey/) });
    expect(contactPerson(db, a.contact_id)!.contacts[0]!.value).toBe(PHONE);
    // The e-mail address, named by no call-back: erased, in place.
    expect(eraseContactPerson(db, other.contact_id, "u_owner")).toMatchObject({ ok: true, erased: [other.contact_id], found_in: [] });
    const after = contactPerson(db, other.contact_id)!.contacts[0]!;
    expect([after.value, after.status]).toEqual(["[erased]", "RETIRED"]);
    // No contact id is given twice.
    const next = addSupplierContact(db, { vendor: "Kustwerk Logistiek B.V.", kind: "email", value: "ap@kustwerk.test", source: "contract", sourceRef: null }, "human");
    expect([a.contact_id, b.contact_id, other.contact_id]).not.toContain(next.contact_id);
    expect((db.prepare("SELECT payload_json FROM audit_log WHERE event = 'callback.contact_erased'").get() as { payload_json: string }).payload_json).not.toContain("kustwerk.test");
  });

  it("the whole number where its country is written: +31 and +32 with the same last nine digits are two people (review a6246)", () => {
    const db = openDb(":memory:");
    const nl = addSupplierContact(db, { vendor: "Zeeland Verpakkingen B.V.", kind: "phone", value: PHONE, source: "contract", sourceRef: "framework 2025" }, "human");
    const be = addSupplierContact(db, { vendor: "Schelde Karton NV", kind: "phone", value: "+32 113 555 0142", source: "contract", sourceRef: null }, "human");
    const local = addSupplierContact(db, { vendor: "Kustwerk Logistiek B.V.", kind: "phone", value: "0113-5550142", source: "contract", sourceRef: null }, "human");
    const ids = (id: string) => contactPerson(db, id)!.contacts.map((x) => x.contact_id);
    expect(ids(nl.contact_id)).toEqual([nl.contact_id, local.contact_id]);
    expect(ids(be.contact_id)).toEqual([be.contact_id, local.contact_id]);
    // Erasing the Dutch number leaves the Belgian one.
    expect(eraseContactPerson(db, nl.contact_id, "u_owner")).toMatchObject({ ok: true, erased: [nl.contact_id, local.contact_id] });
    expect(contactPerson(db, be.contact_id)!.contacts[0]!.value).toBe("+32 113 555 0142");
  });

  it("+31 (0)113 … is +31 113 …: one person at two suppliers, and a call-back on one keeps the other (review a6246)", () => {
    const db = openDb(":memory:");
    const a = addSupplierContact(db, { vendor: "Zeeland Verpakkingen B.V.", kind: "phone", value: PHONE, source: "contract", sourceRef: null }, "human");
    const b = addSupplierContact(db, { vendor: "Kustwerk Logistiek B.V.", kind: "phone", value: "+31 (0)113 555 0142", source: "contract", sourceRef: null }, "human");
    expect(contactPerson(db, b.contact_id)!.contacts.map((x) => x.contact_id)).toEqual([a.contact_id, b.contact_id]);
    db.prepare("INSERT INTO callback_tasks (task_id, vendor, account_sha256, account_last4, change_ref, requested_at, contact_id, opened_by, opened_at, status) VALUES ('T-0001', ?, ?, '3000', 'C-1', ?, ?, 'u1', ?, 'CONFIRMED')")
      .run(a.vendor, "c".repeat(64), "2026-12-01T00:00:00Z", a.contact_id, "2026-12-01T00:00:00Z");
    expect(eraseContactPerson(db, b.contact_id, "u_owner")).toMatchObject({ ok: false, code: "kept" });
    expect(contactPerson(db, b.contact_id)!.contacts.map((x) => x.value)).toEqual([PHONE, "+31 (0)113 555 0142"]);
  });

  it("a number without its country, on file with two countries, is refused with the question which one", () => {
    const db = openDb(":memory:");
    const nl = addSupplierContact(db, { vendor: "Zeeland Verpakkingen B.V.", kind: "phone", value: PHONE, source: "contract", sourceRef: null }, "human");
    addSupplierContact(db, { vendor: "Schelde Karton NV", kind: "phone", value: "+32 113 555 0142", source: "contract", sourceRef: null }, "human");
    const local = addSupplierContact(db, { vendor: "Kustwerk Logistiek B.V.", kind: "phone", value: "0113-5550142", source: "contract", sourceRef: null }, "human");
    expect(eraseContactPerson(db, local.contact_id, "u_owner")).toMatchObject({ ok: false, code: "which", reason: expect.stringMatching(/^which one\? this number is on file with 2 countries/) });
    expect(contactPerson(db, nl.contact_id)!.contacts.map((x) => x.value)).toEqual([PHONE, "0113-5550142"]);
  });

  it("the export names where it came from and the invoices that carry it; the erasure says what stays", () => {
    const db = openDb(":memory:");
    const a = addSupplierContact(db, { vendor: "Zeeland Verpakkingen B.V.", kind: "phone", value: PHONE, source: "contract", sourceRef: "framework 2025" }, "human");
    invoiceReading(db, "AP-0007", JSON.stringify({ vendor: "Zeeland Verpakkingen B.V.", phone: "+31 (0)113 555 0142" }));
    invoiceReading(db, "AP-0008", JSON.stringify({ vendor: "Other B.V.", phone: "+31 20 555 0000" }));
    const p = contactPerson(db, a.contact_id)!;
    expect(p.contacts[0]).toMatchObject({ source: "contract", source_ref: "framework 2025" });
    expect(p.found_in).toEqual(["AP-0007"]);
    expect(p.stays.join(" ")).toMatch(/invoices that carry the number.*the text read from it \(the invoice's reading\) is not.*plain SHA-256.*can be guessed back.*payee\.change_verified/s);
    const out = eraseContactPerson(db, a.contact_id, "u_owner");
    expect(out).toMatchObject({ ok: true, found_in: ["AP-0007"], found_stopped: false, not_opened: [] });
    // The invoice is bookkeeping: its reading is not changed.
    expect((db.prepare("SELECT reading_json FROM ap_invoices WHERE id = 'AP-0007'").get() as { reading_json: string }).reading_json).toContain("555 0142");
  });
});

describe("through the routes", () => {
  let c: TestCloud, A: TestTenant, B: TestTenant, cfo: TestPerson;
  beforeAll(async () => { c = testCloud({ engine: true }); A = await c.tenant("contacts-co"); B = await c.tenant("other-contacts"); cfo = await addPerson(c, "contacts-co", A.session, "cfo", "Cleo CFO"); }, 60_000);
  afterAll(() => c.close());

  it("a key, a CFO, an owner without a fresh passkey and another company are refused; an owner exports and erases", async () => {
    const add = await c.req("POST", "/v1/engine/supplier-contacts", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { vendor: "Zeeland Verpakkingen B.V.", kind: "email", value: "anna@zeeland.test", source: "contract", source_ref: "framework 2025" } });
    expect(add.status, JSON.stringify(add.json)).toBe(201);
    const id = (add.json.contact as { contact_id: string }).contact_id;
    expect((await c.req("GET", `/v1/engine/supplier-contacts/${id}/export`, { key: A.key })).status).toBe(403);
    expect((await c.req("GET", `/v1/engine/supplier-contacts/${id}/export`, { key: B.session })).status).toBe(404);
    const ex = await c.req("GET", `/v1/engine/supplier-contacts/${id}/export`, { key: cfo.session });
    expect(ex.status).toBe(200);
    expect(ex.json.contact_person).toMatchObject({ contacts: [{ contact_id: id, value: "anna@zeeland.test" }], callbacks: [], found_in: [], not_found: expect.stringMatching(/^Not found in the text Purser can read\..*look yourself/) });
    expect((await c.req("POST", `/v1/engine/supplier-contacts/${id}/erase`, { key: A.key, body: {} })).status).toBe(403);
    expect((await c.req("POST", `/v1/engine/supplier-contacts/${id}/erase`, { key: cfo.session, headers: await stepUpHeaders(c, cfo.session, cfo.passkey), body: {} })).status).toBe(403);
    const bare = await c.req("POST", `/v1/engine/supplier-contacts/${id}/erase`, { key: A.session, body: {} });
    expect([bare.status, bare.json.code]).toEqual([403, "step_up_required"]);
    expect((await c.req("POST", `/v1/engine/supplier-contacts/${id}/erase`, { key: B.session, headers: await stepUpHeaders(c, B.session, B.ownerPasskey), body: {} })).status).toBe(404);
    // Under a legal hold: refused with the hold's reason, before the engine is asked; the value stays.
    const erase = async () => c.req("POST", `/v1/engine/supplier-contacts/${id}/erase`, { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: {} });
    expect((await c.req("POST", `/v1/admin/tenants/${A.id}/legal-hold`, { key: ADMIN_TOKEN, body: { reason: "Order of the court, ref. 7" } })).status).toBeLessThan(300);
    const held = await erase();
    expect([held.status, held.json.error]).toEqual([409, expect.stringMatching(/^the company's records are under a legal hold: .*Order of the court, ref\. 7$/)]);
    expect(((await c.req("GET", `/v1/engine/supplier-contacts/${id}/export`, { key: cfo.session })).json.contact_person as { contacts: { value: string }[] }).contacts[0]!.value).toBe("anna@zeeland.test");
    // A hold that cannot be read refuses too.
    const sql = c.env.sql, first = sql.first.bind(sql);
    sql.first = ((q: string, p?: unknown[]) => (/legal_holds/.test(q) ? Promise.reject(new Error("down")) : first(q, p as never))) as typeof sql.first;
    try { expect((await erase()).status).toBe(503); } finally { sql.first = first; }
    expect(((await c.req("GET", `/v1/engine/supplier-contacts/${id}/export`, { key: cfo.session })).json.contact_person as { contacts: { value: string }[] }).contacts[0]!.value).toBe("anna@zeeland.test");
    expect((await c.req("DELETE", `/v1/admin/tenants/${A.id}/legal-hold`, { key: ADMIN_TOKEN })).status).toBeLessThan(300);
    const er = await erase();
    expect(er.status, JSON.stringify(er.json)).toBe(200);
    expect(er.json).toMatchObject({ erased: [id], found_in: [], not_found: expect.stringMatching(/^Not found in the text Purser can read\..*look yourself/), found_stopped: false, not_opened: [], stays: expect.any(Array) });
    expect(((await c.req("GET", `/v1/engine/supplier-contacts/${id}/export`, { key: cfo.session })).json.contact_person as { contacts: { value: string }[] }).contacts[0]!.value).toBe("[erased]");
    const ev = (await c.req("GET", "/v1/security/events", { key: A.session })).json.items as { kind: string }[];
    expect(ev.map((e) => e.kind)).toContain("supplier_contact.erased");
  }, 60_000);
});
