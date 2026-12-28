// Privacy, for real (24 Dec 2026, the auditor's visit): one made-up employee (the CFO, who signs a payment) and one
// made-up supplier contact (on an invoice, in the mail that brought it, in the file's name, on file for a call-back) are
// followed through a whole local copy: every row of every D1 table and of the engine's own database, every object on
// disk and opened, every log line. Then each asks for a copy, a correction and an erasure, and the copy is read again,
// whole. What may stay is a list here, each place with its reason; the same list is docs/privacy/trace.md. A new place
// where a name stays fails this test. test/privacy-coverage.test.ts holds the lists of tables; this one looks.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { receiveEmail } from "../cloud/src/mail.js";
import { CHANGE_BODY_DAYS, purgeExpired } from "../cloud/src/privacy.js";
import { apInstruction } from "../src/ap/reading.js";
import { EXPENSE_ACCOUNTS, readDocument, type Asker } from "../src/ap/read.js";
import { openDb, type DB } from "../src/db/open.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";
import { landLeaves } from "../cloud/src/eraseNow.js";
import { ORIGIN, RP, addPerson, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const EMP = "Wilhelmina Proefpersoon", MARRIED = "Wilhelmina Voorbeeld", EMP_MAIL = "wilhelmina@werkgever.example";
const CONTACT = "Sander Canarius", CONTACT_MAIL = "sander.canarius@bergtex.example", CONTACT_PHONE = "+49 7121 555 0142";
const MARKS = { employee: ["Wilhelmina", "wilhelmina", "Proefpersoon", "Voorbeeld"], contact: ["Canarius", "canarius", "555 0142", "5550142"] };
type Who = keyof typeof MARKS;

/** Where the employee's name may stand after the erasure, and why (docs/privacy/trace.md). */
const EMPLOYEE_STAYS = {
  "d1 audit_rows.payload_json": "who approved a payment: a hash-chained audit row, kept with the books",
  "d1 api_keys.name": "the label an owner typed for a key of the company, never rewritten; the erasure names the key to the owner when it holds the name the person has then",
  "engine approvals.approver": "who signed the payment, beside the hash of the terms their passkey signed",
  "engine audit_log.payload_json": "the same audit rows, in the engine that wrote them",
  "engine money_steps.origin_json": "who set a payment's step in motion: the record that it is never sent twice",
  "engine transfers.origin_json": "who set the transfer in motion, kept with the payment",
};
/** Where the contact's name, address or number may stand after the erasure, and why. */
const CONTACT_STAYS = {
  "d1 audit_rows.payload_json": "the file's name in the audit row of its arrival (hash-chained)",
  "d1 documents.filename": "the file's name, as the company named it: the invoice is bookkeeping",
  "engine ap_documents.filename": "the same file's name, in the engine",
  "engine ap_documents.meta_json": "what the invoice prints (digits and addresses), read to refuse a call-back number copied from the bill itself",
  "engine audit_log.payload_json": "the same audit row, in the engine that wrote it",
  "opened docs": "the invoice itself: bookkeeping, encrypted with the company's own key",
  "opened mail": "the e-mail that brought it, as received; encrypted with the company's own key",
  "opened vault": "the same invoice in the company's archive; encrypted with the company's own key",
};

let c: TestCloud, A: TestTenant, emp: TestPerson, pdf: Buffer, contactId: string;
const ledgers: DB[] = [], logs: string[] = [];
const pass = new FakeAuthenticator();

const files = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? files(p) : [p]; });
const text = (v: unknown): string => (v instanceof Uint8Array ? Buffer.from(v).toString("latin1") : String(v));
/** A mail's or a PDF's words are inside an encoding: the canary PDF by its bytes, a mail by its base64 attachment or sender. */
const carriesContact = (b: Buffer): boolean => b.includes(pdf) || b.toString("latin1").replace(/\s/g, "").includes(pdf.toString("base64").slice(0, 400));

/** Every place that spells one of the two people, now. */
async function where(who: Who): Promise<string[]> {
  const out = new Set<string>();
  const look = (place: string, v: unknown) => { const t = text(v); if (MARKS[who].some((m) => t.includes(m))) out.add(place); };
  for (const { name } of await c.env.sql.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")) {
    for (const r of await c.env.sql.all<Record<string, unknown>>(`SELECT * FROM "${name}"`)) for (const [k, v] of Object.entries(r)) look(`d1 ${name}.${k}`, v);
  }
  for (const db of ledgers.filter((d) => d.open)) {
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]) {
      for (const r of db.prepare(`SELECT * FROM "${name}"`).all() as Record<string, unknown>[]) for (const [k, v] of Object.entries(r)) look(`engine ${name}.${k}`, v);
    }
  }
  for (const f of files(c.dir)) { const b = readFileSync(f); look("disk", f); look("disk", b); if (who === "contact" && carriesContact(b)) out.add("disk"); }
  for (const p of ["t/", "exports/"]) {
    for (const key of await c.env.blobs.list(p)) {
      const b = Buffer.from((await c.env.blobs.get(key))!), place = `opened ${p === "t/" ? key.split("/")[2]! : "exports"}`;
      look(place, b);
      if (who === "contact" && carriesContact(b)) out.add(place);
    }
  }
  look("log", logs.join("\n"));
  return [...out].sort();
}
const owner = async (method: string, path: string, body?: unknown) => c.req(method, path, { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), ...(body === undefined ? {} : { body }) });
const ok = <T extends { status: number; json: unknown }>(r: T): T => { expect(r.status, JSON.stringify(r.json)).toBeLessThan(300); return r; };

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-11-10T09:00:00Z"));
  for (const m of ["log", "info", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(" ")); });
  c = testCloud({ engine: true, onLedger: (_t, d) => { ledgers.push(d); } });
  A = await c.tenant("werkgever");
  // The employee: a person, their address, an alert to it, a push device, a key named after them, a change that names them.
  emp = await addPerson(c, "werkgever", A.session, "cfo", EMP);
  ok(await owner("POST", `/v1/users/${emp.id}/profile`, { email: EMP_MAIL }));
  ok(await owner("POST", "/v1/alerts/targets", { channel: "email", target: EMP_MAIL }));
  ok(await c.req("POST", "/v1/keys", { key: A.session, body: { name: `laptop of ${EMP}`, scopes: ["read"] } }));
  await c.env.sql.run("INSERT INTO headless_push_subs (tenant_id, id, user_id, endpoint, p256dh, auth, created_at) VALUES (?, 'ps_1', ?, 'sealed', 'sealed', 'sealed', '2026-11-08T12:00:00Z')", [A.id, emp.id]);
  expect((await c.req("POST", "/v1/users", { key: A.key, body: { display_name: EMP, email: EMP_MAIL, role: "viewer" } })).status).toBe(202);
  ok(await c.req("POST", "/v1/feedback", { key: emp.session, body: { text: `The approve page is clear. ${EMP}` } }));
  // The contact: printed on an invoice that came by mail and was uploaded, in the file's name, and on file for a call-back.
  pdf = await pdfOf(`${EN}\nYour contact: ${CONTACT}\nPhone: ${CONTACT_PHONE}\nE-mail: ${CONTACT_MAIL}`);
  const raw = new Uint8Array(emlWith(pdf, "BTX-2026-21.pdf"));
  expect(await receiveEmail(c.env.sql, c.env.blobs, { from: CONTACT_MAIL, to: "werkgever@in.purser.test", raw, rawSize: raw.length, setReject: () => undefined }, { domain: "in.purser.test", now: c.clock.now })).toMatchObject({ queued: true });
  ok(await c.req("POST", "/v1/engine/documents", { key: A.session, body: { filename: `invoice from ${CONTACT}.pdf`, mime: "application/pdf", base64: pdf.toString("base64") } }));
  contactId = (ok(await owner("POST", "/v1/engine/supplier-contacts", { vendor: "Bergtex Textil GmbH", kind: "email", value: CONTACT_MAIL, source: "contract", source_ref: `card of ${CONTACT}` })).json.contact as { contact_id: string }).contact_id;
  // The employee signs the payment of that invoice.
  const start = ok(await c.req("POST", "/v1/engine/passkey/start", { key: emp.session }));
  ok(await c.req("POST", "/v1/engine/passkey/finish", { key: emp.session, body: { code: start.json.code, credential: pass.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } }));
  const p = ok(await c.req("POST", "/v1/engine/invoices/AP-0001/pay", { key: A.session })).json.proposal as { id: string; terms_sha256: string; challenge: string };
  expect(ok(await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: emp.session, body: { terms_sha256: p.terms_sha256, credential: pass.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: 2 }) } })).json).toMatchObject({ status: "approved" });
}, 60_000);
afterAll(() => { c.close(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("two made-up people in a local copy, followed everywhere", () => {
  it("before anything is asked: they are where the inventory says, never in a log line, never readable on disk", async () => {
    const e = await where("employee"), s = await where("contact");
    expect(e).toEqual(expect.arrayContaining(["d1 users.display_name", "d1 users.email", "d1 api_keys.name", "d1 pending_changes.body", "d1 pilot_feedback.text", "engine passkeys.label"]));
    expect(s).toEqual(expect.arrayContaining(["engine supplier_contacts.value", "engine ap_documents.meta_json", "opened docs", "opened mail"]));
    for (const places of [e, s]) { expect(places).not.toContain("log"); expect(places).not.toContain("disk"); }
    expect(logs.length).toBeGreaterThan(3);
  });

  it("access: the employee's copy has their address, devices and keys; nothing of the contact", async () => {
    const d = ok(await c.req("GET", "/v1/me/data", { key: emp.session })).json;
    expect(d.person).toMatchObject({ display_name: EMP, email: EMP_MAIL });
    expect(d.alert_addresses).toEqual([{ channel: "email", address: EMP_MAIL, created_at: expect.any(String) }]);
    expect(d.devices).toMatchObject([{ created_at: expect.any(String), removed_at: null }]);
    // Only an owner makes keys: none is this person's, and the owner's own copy names the one they made.
    expect(d.keys_made).toEqual([]);
    expect(ok(await c.req("GET", "/v1/me/data", { key: A.session })).json.keys_made).toEqual(expect.arrayContaining([expect.objectContaining({ name: "laptop of someone else at your company", revoked_at: null })]));
    expect(d.messages).toEqual([{ text: `The approve page is clear. ${EMP}`, at: expect.any(String), answers: [] }]);
    expect(JSON.stringify(d)).not.toMatch(/anarius|secret|endpoint|p256dh/);
  });

  it("correction: the new name everywhere it is live; the label of a key is not touched", async () => {
    ok(await c.req("POST", "/v1/me/name", { key: emp.session, body: { display_name: MARRIED } }));
    expect((await c.env.sql.all<{ name: string }>("SELECT name FROM api_keys WHERE tenant_id = ? AND name LIKE 'laptop%'", [A.id]))).toEqual([{ name: `laptop of ${EMP}` }]);
  });

  it("the contact's copy and erasure name the invoice that prints their address, and say what stays", async () => {
    const copy = ok(await c.req("GET", `/v1/engine/supplier-contacts/${contactId}/export`, { key: A.session })).json.contact_person as { found_in: string[]; contacts: { value: string }[] };
    expect(copy.contacts.map((x) => x.value)).toEqual([CONTACT_MAIL]);
    // Before 24 Dec 2026 this said "no invoice", while AP-0001 prints it.
    expect(copy.found_in).toEqual(["AP-0001"]);
    const gone = ok(await owner("POST", `/v1/engine/supplier-contacts/${contactId}/erase`, {})).json as { found_in: string[]; stays: string[] };
    expect(gone.found_in).toEqual(["AP-0001"]);
    expect(gone.stays.join(" ")).toMatch(/e-mails that brought invoices/);
    expect(await where("contact")).toEqual(Object.keys(CONTACT_STAYS).sort());
  });

  it("the employee's erasure: gone everywhere but in the record of who approved a payment", async () => {
    // They are the CFO: it waits 72 hours, in which nothing is gone yet (cloud/src/cfoGone.ts), and is then carried out.
    expect(ok(await owner("POST", `/v1/users/${emp.id}/erase`)).status).toBe(202);
    c.clock.now = new Date(c.clock.now.getTime() + 72 * 3_600_000);
    expect(await landLeaves(c.env, c.clock.now)).toEqual({ erased: 1, dropped: 0 });
    A.session = await signIn(c, "werkgever", A.ownerPasskey);
    expect(await where("employee")).toEqual(Object.keys(EMPLOYEE_STAYS).sort());
    // The change a key proposed was past its day by then: it is expired, never confirmed, and its words are gone.
    expect(await c.env.sql.all("SELECT status, decided_by, body FROM pending_changes WHERE tenant_id = ?", [A.id])).toEqual([{ status: "pending", decided_by: null, body: '{"erased":true,"role":"viewer"}' }]);
    expect((await c.env.sql.first<{ detail: string }>("SELECT detail FROM erasures WHERE tenant_id = ?", [A.id]))!.detail).toMatch(/taken out of 0 key name\(s\) and 1 proposed change\(s\); 1 feedback note\(s\) deleted.*; 0 waiting change\(s\) refused$/);
  });

  it("the company leaves: its export holds the books, and after the purge neither person is anywhere", async () => {
    const x = ok(await owner("POST", "/v1/export/staged")).json.id as string;
    // The export carries the books, so it carries the same places; it goes with them.
    expect(await where("contact")).toContain("opened exports");
    await c.env.sql.run("UPDATE exports SET downloaded_at = ? WHERE id = ?", [c.clock.now.toISOString(), x]);
    ok(await owner("POST", "/v1/offboarding", { confirm: "werkgever", export_id: x }));
    c.clock.now = new Date(c.clock.now.getTime() + 32 * 86_400_000);
    expect(await purgeExpired(c.env.sql, c.env.blobs, c.clock.now, c.env.engine)).toEqual([A.id]);
    expect(await where("employee")).toEqual([]);
    expect(await where("contact")).toEqual([]);
  }, 30_000);
});

describe("beside the two people", () => {
  it("a proposed change's words go after 30 days, in every company but one under a legal hold", async () => {
    const [B, H] = [await c.tenant("change-co"), await c.tenant("held-co")];
    for (const t of [B, H]) expect((await c.req("POST", "/v1/users", { key: t.key, body: { display_name: "Nora Nieuw", role: "viewer" } })).status).toBe(202);
    await c.env.sql.run("INSERT INTO legal_holds (tenant_id, set_at, set_by, reason) VALUES (?, 'x', 'x', 'x')", [H.id]);
    const bodies = async () => (await c.env.sql.all<{ t: string; n: number }>("SELECT tenant_id AS t, length(body) AS n FROM pending_changes WHERE tenant_id IN (?, ?)", [B.id, H.id])).filter((r) => r.n > 0).map((r) => r.t).sort();
    await purgeExpired(c.env.sql, c.env.blobs, new Date(c.clock.now.getTime() + (CHANGE_BODY_DAYS - 1) * 86_400_000));
    expect(await bodies()).toEqual([B.id, H.id].sort());
    await purgeExpired(c.env.sql, c.env.blobs, new Date(c.clock.now.getTime() + (CHANGE_BODY_DAYS + 1) * 86_400_000));
    expect(await bodies()).toEqual([H.id]);
  });

  it("a model call carries the invoice's own text, contact and all, and nothing of an employee: the inventory says so", async () => {
    const sent: string[] = [];
    const asker = { ask: async (a: { instruction?: string; document?: string }, own: () => unknown) => { sent.push(`${a.instruction}\n${a.document}`); return { value: own(), source: "fallback", model: null, note: "test" }; } } as unknown as Asker;
    const db = openDb(":memory:");
    await readDocument(db, asker, `${EN}\nYour contact: ${CONTACT}\nE-mail: ${CONTACT_MAIL}`, "a".repeat(64));
    db.close();
    expect(sent).toEqual([expect.stringContaining(CONTACT_MAIL)]);
    expect(sent[0]).toContain(apInstruction(EXPENSE_ACCOUNTS));
    expect(MARKS.employee.some((m) => sent[0]!.includes(m))).toBe(false);
  });

  it("docs/privacy/trace.md names every place that stays, with the same reason", () => {
    const page = readFileSync("docs/privacy/trace.md", "utf8").replaceAll("\r\n", "\n");
    for (const [who, list] of [["employee", EMPLOYEE_STAYS], ["contact", CONTACT_STAYS]] as const) for (const [place, why] of Object.entries(list)) expect(page, `${who}: ${place}`).toContain(`| ${who} | \`${place}\` | ${why} |`);
  });
});
