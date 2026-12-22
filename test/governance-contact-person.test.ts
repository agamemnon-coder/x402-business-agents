// A supplier's contact person: their own data out, and their erasure (22 Dec 2026, governance;
// src/policy/callbackVerify.ts contactPerson, eraseContactPerson; the engine's routes). The refusals first: a key, a
// CFO, an owner without a fresh passkey, another company; and a contact a signed call-back names is kept, with the
// reason, because its outcome covers the hash of that number and the execution guard checks it again before every
// payment to that account. Then: export, and erasure in place (no contact id is ever given twice). No network.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb } from "../src/db/open.js";
import { addSupplierContact, contactPerson, eraseContactPerson } from "../src/policy/callbackVerify.js";
import { addPerson, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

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
    expect(eraseContactPerson(db, other.contact_id, "u_owner")).toEqual({ ok: true, erased: [other.contact_id] });
    const after = contactPerson(db, other.contact_id)!.contacts[0]!;
    expect([after.value, after.status]).toEqual(["[erased]", "RETIRED"]);
    // No contact id is given twice.
    const next = addSupplierContact(db, { vendor: "Kustwerk Logistiek B.V.", kind: "email", value: "ap@kustwerk.test", source: "contract", sourceRef: null }, "human");
    expect([a.contact_id, b.contact_id, other.contact_id]).not.toContain(next.contact_id);
    expect((db.prepare("SELECT payload_json FROM audit_log WHERE event = 'callback.contact_erased'").get() as { payload_json: string }).payload_json).not.toContain("kustwerk.test");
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
    expect(ex.json.contact_person).toMatchObject({ contacts: [{ contact_id: id, value: "anna@zeeland.test" }], callbacks: [] });
    expect((await c.req("POST", `/v1/engine/supplier-contacts/${id}/erase`, { key: A.key, body: {} })).status).toBe(403);
    expect((await c.req("POST", `/v1/engine/supplier-contacts/${id}/erase`, { key: cfo.session, headers: await stepUpHeaders(c, cfo.session, cfo.passkey), body: {} })).status).toBe(403);
    const bare = await c.req("POST", `/v1/engine/supplier-contacts/${id}/erase`, { key: A.session, body: {} });
    expect([bare.status, bare.json.code]).toEqual([403, "step_up_required"]);
    expect((await c.req("POST", `/v1/engine/supplier-contacts/${id}/erase`, { key: B.session, headers: await stepUpHeaders(c, B.session, B.ownerPasskey), body: {} })).status).toBe(404);
    const er = await c.req("POST", `/v1/engine/supplier-contacts/${id}/erase`, { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: {} });
    expect(er.status, JSON.stringify(er.json)).toBe(200);
    expect(((await c.req("GET", `/v1/engine/supplier-contacts/${id}/export`, { key: cfo.session })).json.contact_person as { contacts: { value: string }[] }).contacts[0]!.value).toBe("[erased]");
    const ev = (await c.req("GET", "/v1/security/events", { key: A.session })).json.items as { kind: string }[];
    expect(ev.map((e) => e.kind)).toContain("supplier_contact.erased");
  }, 60_000);
});
