// What the agreement gate asks beside the signed agreement (24 Dec 2026; docs/pilot/agreement-gate.md): the refusals
// first. Each condition closes the way in for a company's own invoices by itself, with its own code and words; practice
// invoices stay possible; nothing already here is hidden or deleted.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newAdminKey } from "../cloud/src/adminKeys.js";
import { ADMIN_STEP_UP_HEADER } from "../cloud/src/adminPasskeys.js";
import { AGREEMENT_JS, AGREEMENT_WORDS } from "../cloud/src/consoleAgreement.js";
import { NL_EXACT, NL_PATTERNS } from "../cloud/src/consoleNl.js";
import { ADMIN_STEP_UP_ALWAYS } from "../cloud/src/adminPasskeys.js";
import type { Sql } from "../cloud/src/store.js";
import { AGREEMENT_DRAFT, AGREEMENT_WITHDRAWN, LEAK_CONTACT_MISSING, SUBPROCESSOR_MISSING, agreementOf, agreementsByCompany, isDraftVersion, ownInvoicesState, requireOwnInvoicesOpen, useBedrockSetting, recordAgreement, withdrawAgreement, type AgreementBody } from "../cloud/src/pilotAgreement.js";
import { pushPayload } from "../cloud/src/headless/push.js";
import { DPA_SUBPROCESSORS, GATE_SUBPROCESSORS, SUBPROCESSORS } from "../src/compliance/dpaSubprocessors.js";
import { PROCESSOR_ACTIVITIES } from "../src/compliance/gdpr.js";
import { personalDataRecipients } from "../src/compliance/templates.js";
import { GATE_CODES } from "../src/compliance/gateCodes.js";
import { bindingTexts } from "../src/redesign/legal.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { signInAssertion, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { FINAL_TEXT, recordTestAgreement } from "./support/pilotAgreement.js";

let c: TestCloud, pdf: Buffer, A: { key: string; keyUp: string; session: string; sessionUp: string };
beforeAll(async () => { c = testCloud({ engine: true }); pdf = await pdfOf(EN); A = await person("gate-records-admin"); }, 120_000);
afterAll(() => c.close());

const signed = { version: "0.2", language: "en", signed_on: "2026-11-02", signatory_name: "Test Signatory", signatory_role: "Director", leak_contact: { name: "Test Contact", email: "privacy@firm.example", phone: "+31 20 000 0000" }, confirmed: true };
const upload = (t: TestTenant) => c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: "invoice.pdf", mime: "application/pdf", base64: pdf.toString("base64") } });
const invoices = async (t: TestTenant) => (await c.env.engine!(t.id).invoices()).length;
const state = (t: TestTenant) => ownInvoicesState(c.env.sql, t.id, c.clock.now);
const admin = (method: string, path: string, body?: unknown, key = A.session, up: string | null = A.sessionUp) =>
  c.req(method, path, { key, ...(body === undefined ? {} : { body }), ...(up ? { headers: { [ADMIN_STEP_UP_HEADER]: up } } : {}) });
/** Refused with this code, in words, and nothing was filed; practice still works. */
async function closed(t: TestTenant, code: string, words: RegExp) {
  const had = await invoices(t), r = await upload(t);
  expect([r.status, r.json.code], JSON.stringify(r.json).slice(0, 300)).toEqual([403, code]);
  expect(r.json.error).toMatch(words);
  expect(r.json.error).toMatch(/Nothing was taken in\..*practice invoices/);
  expect(await invoices(t)).toBe(had);
  expect((await c.req("GET", "/v1/me", { key: t.session })).json.own_invoices).toBe(code);
}
async function person(id: string) {
  const k = await newAdminKey({ id, scopes: ["tenants", "recovery", "read", "try"], days: 30, now: c.clock.now });
  c.env.adminKeys = [c.env.adminKeys, k.entry].filter(Boolean).join(",");
  const pk = softPasskey(), credential_id = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url"), p = { pk, credential_id };
  const xy = (h: string) => Buffer.from(h.slice(2), "hex").toString("base64url");
  const reg = await c.req("POST", "/v1/admin/passkey/challenge", { key: k.key, body: { purpose: "register" } });
  expect((await c.req("POST", "/v1/admin/passkey", { key: k.key, body: { challenge_id: reg.json.challenge_id, credential_id, x: xy(pk.key.qx), y: xy(pk.key.qy), assertion: signInAssertion(p, reg.json.challenge as string) } })).status).toBe(201);
  const ch = await c.req("POST", "/v1/admin/passkey/challenge", { key: k.key, body: { purpose: "step-up" } });
  const up = await c.req("POST", "/v1/admin/step-up", { key: k.key, body: { challenge_id: ch.json.challenge_id, credential_id, assertion: signInAssertion(p, ch.json.challenge as string) } });
  const si = await c.req("POST", "/v1/admin/signin/challenge", {});
  const s = await c.req("POST", "/v1/admin/signin", { body: { challenge_id: si.json.challenge_id, credential_id, assertion: signInAssertion(p, si.json.challenge as string) } });
  return { key: k.key, keyUp: up.json.step_up as string, session: s.json.session as string, sessionUp: s.json.step_up as string };
}

describe("a draft text opens nothing", () => {
  it("a version marked as a draft, or with open notes for a lawyer, is recorded and still refuses real invoices; practice works", async () => {
    const T = await c.tenant("rec-draft", { pilot: true, agreement: false });
    await recordTestAgreement(c.env.sql, T.id, c.clock.now);
    await c.env.sql.run("DELETE FROM pilot_agreement WHERE tenant_id = ?", [T.id]);
    const r = await admin("POST", `/v1/admin/tenants/${T.id}/agreement`, signed);
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json.agreement).toMatchObject({ version: "0.2", draft: true });
    await closed(T, "agreement_draft", /draft/);
    expect((await c.req("POST", "/v1/sandbox/generate", { key: T.session, body: { pack: "mixed", n: 1, seed: "draft" } })).status).toBe(201);
  }, 60_000);

  it("a record without its texts, or with no word on whether they were final, is closed too", async () => {
    const T = await c.tenant("rec-unknown", { bare: true });
    expect(await state(T)).toBe("open");
    await c.env.sql.run("UPDATE pilot_agreement_texts SET texts_json = ? WHERE tenant_id = ?", [JSON.stringify([{ ...FINAL_TEXT[0], draft: true }]), T.id]);
    expect(await state(T)).toBe("agreement_draft");
    // An open note, a text that does not say, and no text at all are not final either.
    for (const texts of [[{ ...FINAL_TEXT[0], counsel_open: 1 }], [{ ...FINAL_TEXT[0], draft: undefined }], [FINAL_TEXT[0], { ...FINAL_TEXT[0], counsel_open: undefined }], []]) {
      await c.env.sql.run("UPDATE pilot_agreement_texts SET texts_json = ? WHERE tenant_id = ?", [JSON.stringify(texts), T.id]);
      expect(await state(T), JSON.stringify(texts)).toBe("agreement_draft");
    }
    await c.env.sql.run("UPDATE pilot_agreement_texts SET texts_json = ?, recorded_at = 'another' WHERE tenant_id = ?", [JSON.stringify(FINAL_TEXT), T.id]);
    expect((await agreementOf(c.env.sql, T.id))!.draft).toBeNull();
    expect(await state(T)).toBe("agreement_draft");
    // A version the committed file still calls a draft is closed whatever its row says.
    await c.env.sql.run("UPDATE pilot_agreement_texts SET version = '0.2', recorded_at = (SELECT recorded_at FROM pilot_agreement WHERE tenant_id = ?) WHERE tenant_id = ?", [T.id, T.id]);
    await c.env.sql.run("UPDATE pilot_agreement SET version = '0.2' WHERE tenant_id = ?", [T.id]);
    expect(await state(T)).toBe("agreement_draft");
  });

  it("the committed file says per text what the text itself says: its draft mark and its open notes; a text that says nothing counts as a draft", () => {
    const file = JSON.parse(readFileSync("docs/compliance/binding-texts.json", "utf8")) as { agreements: Record<string, Record<"en" | "nl", { doc: string; draft?: boolean; counsel_open?: number }[]>> };
    for (const l of ["en", "nl"] as const) {
      const now = bindingTexts(l), was = file.agreements[now.version]![l];
      for (const t of now.texts) expect(was.find((w) => w.doc === t.doc), t.doc).toMatchObject({ draft: t.draft, counsel_open: t.counsel_open });
      expect(isDraftVersion(now.version, l)).toBe(now.texts.some((t) => t.draft || t.counsel_open > 0));
      const noted = bindingTexts(l, (d) => readFileSync(d, "utf8").replace(/ \(draft\)| \(concept\)/, "").replace(/\*Counsel: open[^*]*\*/g, ""));
      expect(noted.texts.map((t) => [t.draft, t.counsel_open])).toEqual(noted.texts.map(() => [false, 0]));
    }
    expect(isDraftVersion("9.9", "en")).toBe(true);
    // Nothing says a lawyer read it: no text's own control table does, and the page's words say it is a draft.
    expect(isDraftVersion("0.2", "en")).toBe(true);
    expect(isDraftVersion("0.2", "nl")).toBe(true);
  });
});

describe("withdrawing a recorded agreement", () => {
  const withdraw = (t: TestTenant, key?: string, up?: string | null, body: unknown = { confirmed: true }) => admin("POST", `/v1/admin/tenants/${t.id}/agreement/withdraw`, body, key, up);

  it("only a person, with a fresh passkey check: no key, no session alone, not without the tick, not for a company with none", async () => {
    const T = await c.tenant("rec-wd-who", { agreement: false });
    expect((await withdraw(T)).status).toBe(404);
    await recordTestAgreement(c.env.sql, T.id, c.clock.now);
    const byKey = await withdraw(T, A.key, A.keyUp);
    expect([byKey.status, byKey.json.code]).toEqual([403, "agreement_person"]);
    const alone = await withdraw(T, A.session, null);
    expect([alone.status, alone.json.code]).toEqual([403, "admin_step_up_required"]);
    for (const own of [T.session, T.key]) expect((await withdraw(T, own, null)).status).toBeGreaterThanOrEqual(401);
    for (const bad of [{}, { confirmed: false }, { confirmed: true, delete: true }]) expect((await withdraw(T, A.session, A.sessionUp, bad)).status).toBe(400);
    expect(await state(T)).toBe("open");
  }, 60_000);

  it("stops new real invoices of that company alone; everything already in, the record and its texts stay; it is logged and the owners can read it", async () => {
    const T = await c.tenant("rec-wd", { pilot: true }), U = await c.tenant("rec-wd-other");
    expect((await upload(T)).status).toBe(200);
    const rows = async () => Promise.all(["pilot_agreement", "pilot_agreement_texts"].map((t) => c.env.sql.all(`SELECT * FROM ${t} WHERE tenant_id = ?`, [T.id])));
    const was = await rows();
    const r = await withdraw(T);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ agreement: { version: "1.0", withdrawn_at: c.clock.now.toISOString() }, already: false });
    await closed(T, "agreement_withdrawn", /withdrawn/);
    expect(await state(U)).toBe("open");
    expect(await invoices(T)).toBe(1);
    expect(await rows()).toEqual(was);
    expect((await c.req("GET", "/v1/invoices", { key: T.session })).status).toBe(200);
    expect((await c.req("POST", "/v1/sandbox/generate", { key: T.session, body: { pack: "mixed", n: 1, seed: "wd" } })).status).toBe(201);
    const events = async () => ((await c.req("GET", "/v1/security/events", { key: T.session })).json.items as { kind: string; actor: string; detail: unknown }[]).filter((e) => e.kind === "pilot.agreement_withdrawn");
    expect(await events()).toMatchObject([{ actor: "platform:gate-records-admin", detail: { version: "1.0" } }]);
    // Once more changes nothing and writes nothing.
    expect((await withdraw(T)).json).toMatchObject({ already: true });
    expect(await events()).toHaveLength(1);
    // A new record opens it again, also one made in the same millisecond; the withdrawal stays on record.
    await admin("POST", `/v1/admin/tenants/${T.id}/agreement`, signed);
    expect(await agreementOf(c.env.sql, T.id)).toMatchObject({ version: "0.2", withdrawn_at: null });
    expect(await state(T)).toBe("agreement_draft");
    expect(await c.env.sql.all("SELECT version FROM pilot_agreement_withdrawals WHERE tenant_id = ?", [T.id])).toEqual([{ version: "1.0" }]);
  }, 60_000);

  it("the withdrawal and its event are written both or neither, and a withdrawal that cannot be read closes the gate", async () => {
    const T = await c.tenant("rec-wd-event");
    await c.env.sql.run("CREATE TRIGGER no_wd_event BEFORE INSERT ON security_events WHEN NEW.kind = 'pilot.agreement_withdrawn' BEGIN SELECT RAISE(ABORT, 'the log is away'); END");
    try { expect((await withdraw(T)).status).toBeGreaterThanOrEqual(500); expect(await state(T)).toBe("open"); } finally { await c.env.sql.run("DROP TRIGGER no_wd_event"); }
    await c.env.sql.run("ALTER TABLE pilot_agreement_withdrawals RENAME TO wd_away");
    try { await expect(state(T)).rejects.toThrow(/no such table/); expect((await upload(T)).status).toBeGreaterThanOrEqual(500); } finally { await c.env.sql.run("ALTER TABLE wd_away RENAME TO pilot_agreement_withdrawals"); }
  }, 60_000);
});

describe("a withdrawal and what happens beside it", () => {
  /** The database as the withdrawal sees it, with `first` done between its reading and its writing. */
  const between = (first: () => Promise<unknown>): Sql => {
    let once = true;
    return new Proxy(c.env.sql, { get: (o, k) => k !== "batch" ? ((v: unknown) => typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(o) : v)(Reflect.get(o, k)) : async (...a: Parameters<Sql["batch"]>) => { if (once) { once = false; await first(); } return o.batch(...a); } });
  };
  const told = async (T: TestTenant) => (await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM security_events WHERE tenant_id = ? AND kind = 'pilot.agreement_withdrawn'", [T.id]))!.n;

  it("a record made meanwhile: nothing is withdrawn, nothing is logged, and it says so instead of reporting success", async () => {
    const T = await c.tenant("rec-race-new");
    const sql = between(() => recordAgreement(c.env.sql, T.id, { ...signed, language: "en" } as AgreementBody, "platform:other", c.clock.now));
    await expect(withdrawAgreement(sql, T.id, "platform:a", c.clock.now)).rejects.toMatchObject({ status: 409, code: "agreement_replaced" });
    expect(await agreementOf(c.env.sql, T.id)).toMatchObject({ version: "0.2", withdrawn_at: null });
    expect(await told(T)).toBe(0);
  });

  it("a record made right after: it says that the older one was withdrawn and the new one stands", async () => {
    const T = await c.tenant("rec-race-after");
    const real = c.env.sql, sql = new Proxy(real, { get: (o, k) => k !== "batch" ? ((v: unknown) => typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(o) : v)(Reflect.get(o, k)) : async (...a: Parameters<Sql["batch"]>) => { const r = await o.batch(...a); await recordAgreement(real, T.id, signed as AgreementBody, "platform:other", c.clock.now); return r; } });
    await expect(withdrawAgreement(sql, T.id, "platform:a", c.clock.now)).rejects.toMatchObject({ status: 409, code: "agreement_replaced", message: expect.stringMatching(/^the older record was withdrawn/) });
    expect(await told(T)).toBe(1);
    expect(await agreementOf(real, T.id)).toMatchObject({ withdrawn_at: null });
  });

  it("two at once: one withdraws, the other hears that it was done already, and it is logged once", async () => {
    const T = await c.tenant("rec-race-two");
    const sql = between(() => withdrawAgreement(c.env.sql, T.id, "platform:first", c.clock.now));
    expect(await withdrawAgreement(sql, T.id, "platform:second", c.clock.now)).toMatchObject({ already: true, agreement: { withdrawn_at: c.clock.now.toISOString() } });
    expect(await told(T)).toBe(1);
    expect(await state(T)).toBe("agreement_withdrawn");
  });

  it("works under the platform freeze, for it only closes; recording waits", async () => {
    const T = await c.tenant("rec-wd-freeze");
    expect((await admin("POST", "/v1/admin/freeze", { on: true, reason: "drill" })).status).toBe(200);
    try {
      expect((await admin("POST", `/v1/admin/tenants/${T.id}/agreement`, signed)).status).toBe(503);
      expect((await admin("POST", "/v1/admin/subprocessor-agreements/resend", { counterparty: "Example Ltd", document: "Terms", agreed_on: "2026-11-02", read_by: "Test Reader", confirmed: true })).status).toBe(503);
      expect((await admin("POST", `/v1/admin/tenants/${T.id}/agreement/withdraw`, { confirmed: true })).status).toBe(200);
      expect((await admin("POST", "/v1/admin/subprocessor-agreements/resend/withdraw", { confirmed: true })).status).toBe(200);
    } finally { expect((await admin("POST", "/v1/admin/freeze", { on: false, reason: "drill over" })).status).toBe(200); }
    expect(await state(T)).toBe("agreement_withdrawn");
    await recordTestAgreement(c.env.sql, T.id, c.clock.now);
  }, 60_000);

  it("the platform page says of a draft that it opens nothing", async () => {
    const T = await c.tenant("rec-draft-page", { agreement: false }), U = await c.tenant("rec-final-page");
    expect((await admin("POST", `/v1/admin/tenants/${T.id}/agreement`, signed)).status).toBe(201);
    const of = (await agreementsByCompany(c.env.sql));
    expect(of.get(T.id)).toEqual({ version: "0.2", signed_on: signed.signed_on, draft: true });
    expect(of.get(U.id)).not.toHaveProperty("draft");
    // A row that cannot be read is no final text; the page still shows every company.
    await c.env.sql.run("UPDATE pilot_agreement_texts SET texts_json = '{' WHERE tenant_id = ?", [U.id]);
    expect((await agreementsByCompany(c.env.sql)).get(U.id)).toMatchObject({ draft: true });
    for (const w of [AGREEMENT_WORDS.en, AGREEMENT_WORDS.nl]) expect((w as Record<string, string>).has_draft).toBeTruthy();
    expect(AGREEMENT_JS).toContain("agw(a.draft?'has_draft':'has'");
  }, 60_000);

  it("the contact and the readers' names are read with a fresh passkey check only, whatever the deployment asks of its admins", () => {
    for (const r of ["GET /v1/admin/leak-contacts", "GET /v1/admin/tenants/{id}/agreement", "GET /v1/admin/subprocessor-agreements"]) expect(ADMIN_STEP_UP_ALWAYS.has(r), r).toBe(true);
  });

  it("a company's runner hears a code that every version knows, with the real one beside it", async () => {
    const T = await c.tenant("rec-runner");
    const push = () => c.req("POST", "/v1/sync", { key: T.key, body: { invoices: [{ id: "AP-0001", vendor: "V", invoice_no: "1", due_date: "2026-12-02", currency: "EUR", total: "10.00", status: "ready", doc_sha256: "a".repeat(64), body: {}, received_at: c.clock.now.toISOString(), updated_at: c.clock.now.toISOString() }] } });
    await c.env.sql.run("DELETE FROM pilot_leak_contacts WHERE tenant_id = ?", [T.id]);
    const r = await push();
    expect([r.status, r.json.code, r.json.gate_code], JSON.stringify(r.json)).toEqual([403, "agreement_missing", "leak_contact_missing"]);
    expect(String(r.json.error)).toMatch(/whom to call/);
    await admin("POST", `/v1/admin/tenants/${T.id}/agreement/withdraw`, { confirmed: true });
    expect((await push()).json).toMatchObject({ code: "agreement_missing", gate_code: "agreement_withdrawn" });
  }, 60_000);
});

describe("whom to call at the company when data leaks", () => {
  it("no contact, no real invoices; one makes no difference to another company", async () => {
    const T = await c.tenant("rec-leak", { pilot: true }), U = await c.tenant("rec-leak-other");
    await c.env.sql.run("DELETE FROM pilot_leak_contacts WHERE tenant_id = ?", [T.id]);
    await closed(T, "leak_contact_missing", /whom to call/);
    expect(await state(U)).toBe("open");
  }, 60_000);

  it("an agreement is not recorded without a whole contact, and both are written or neither", async () => {
    const T = await c.tenant("rec-leak-form", { agreement: false });
    const { leak_contact: contact, ...without } = signed;
    for (const bad of [undefined, {}, { ...contact, name: "" }, { ...contact, email: "privacy" }, { ...contact, phone: "call us" }, { ...contact, phone: "" }, { ...contact, note: "x" }])
      expect((await admin("POST", `/v1/admin/tenants/${T.id}/agreement`, { ...without, ...(bad ? { leak_contact: bad } : {}) })).status, JSON.stringify(bad)).toBe(400);
    expect(await agreementOf(c.env.sql, T.id)).toBeNull();
    await c.env.sql.run("CREATE TRIGGER no_contact BEFORE INSERT ON pilot_leak_contacts BEGIN SELECT RAISE(ABORT, 'away'); END");
    try { expect((await admin("POST", `/v1/admin/tenants/${T.id}/agreement`, signed)).status).toBeGreaterThanOrEqual(500); } finally { await c.env.sql.run("DROP TRIGGER no_contact"); }
    expect(await agreementOf(c.env.sql, T.id)).toBeNull();
    const r = await admin("POST", `/v1/admin/tenants/${T.id}/agreement`, signed);
    expect([r.status, r.json.leak_contact]).toEqual([201, contact]);
    // The name, address and number are in no event, notice or list of companies.
    const events = JSON.stringify((await c.req("GET", "/v1/security/events", { key: T.session })).json);
    expect(events).toContain("pilot.agreement_recorded");
    expect(events + JSON.stringify((await admin("GET", "/v1/admin/companies")).json)).not.toMatch(/Test Contact|privacy@firm|000 0000/);
  }, 60_000);

  it("the platform admin reads them in one list during an incident, also under the freeze; a company never does, and has its own in its export", async () => {
    const T = await c.tenant("rec-leak-list"), U = await c.tenant("rec-leak-none", { agreement: false });
    for (const own of [T.session, T.key]) expect((await admin("GET", "/v1/admin/leak-contacts", undefined, own, null)).status).toBeGreaterThanOrEqual(401);
    expect((await admin("GET", "/v1/admin/leak-contacts", undefined, A.session, null)).json.code).toBe("admin_step_up_required");
    expect((await admin("POST", "/v1/admin/freeze", { on: true, reason: "drill" })).status).toBe(200);
    try {
      const items = (await admin("GET", "/v1/admin/leak-contacts")).json.items as { id: string; slug: string; contact: unknown }[];
      expect(items.find((x) => x.id === T.id)).toMatchObject({ slug: "rec-leak-list", contact: { name: "Test Contact", email: "privacy@firm.example", phone: "+31 20 000 0000" } });
      // A company with none is named too: a gap that shows is one somebody can close.
      expect(items.find((x) => x.id === U.id)).toMatchObject({ slug: "rec-leak-none", contact: null });
    } finally { expect((await admin("POST", "/v1/admin/freeze", { on: false, reason: "drill over" })).status).toBe(200); }
    const out = (await c.req("GET", "/v1/export", { key: T.key })).json.pilot_leak_contacts as Record<string, string>[];
    expect(out).toMatchObject([{ tenant_id: T.id, name: "Test Contact" }]);
    expect(JSON.stringify(out)).not.toMatch(/recorded_by|platform:/);
  }, 60_000);
});

describe("an agreement with every subprocessor an invoice can reach", () => {
  const full = { counterparty: "Example Ltd", document: "Data processing addendum, version 3", agreed_on: "2026-11-02", read_by: "Test Reader", confirmed: true };
  const record = (id: string, body: unknown = full, key?: string, up?: string | null) => admin("POST", `/v1/admin/subprocessor-agreements/${id}`, body, key, up);
  const list = async () => (await admin("GET", "/v1/admin/subprocessor-agreements")).json as { items: { id: string; name: string; missing: string | null; agreement: Record<string, unknown> | null }[]; missing: number };
  let T: TestTenant;
  beforeAll(async () => { T = await c.tenant("rec-sub", { pilot: true }); });

  it("the list is Annex III: every provider it names, and no other", () => {
    expect([...DPA_SUBPROCESSORS].sort()).toEqual(personalDataRecipients().map((p) => p.id).sort());
    const dpa = readFileSync("docs/compliance/templates/dpa.md", "utf8"), annex = dpa.slice(dpa.indexOf("<!-- subprocessors:start"), dpa.indexOf("<!-- subprocessors:end"));
    expect([...annex.matchAll(/^\| \*\*(.+?)\*\* \|/gm)].map((m) => m[1])).toEqual(personalDataRecipients().map((p) => p.name));
  });

  it("each says whether an invoice, its text or its payer and payee can reach it, and why; every yes is asked for by the gate", async () => {
    for (const [id, s] of Object.entries(SUBPROCESSORS)) { expect(typeof s.reaches_invoices, id).toBe("boolean"); expect(s.why, id).toMatch(/^[A-Z][^\n]{20,200}\.$/); }
    const yes = Object.entries(SUBPROCESSORS).filter(([, s]) => s.reaches_invoices).map(([id]) => id);
    expect([...GATE_SUBPROCESSORS]).toEqual(yes);
    // The record of processing decides, not this list alone: of what Purser does for the company, only the sign-in (R1)
    // and the push to a person's own browser (R21) hold nothing of an invoice, so whoever receives data of any other activity can never say no.
    const signInOnly = new Set(["R1", "R21"]);
    for (const a of PROCESSOR_ACTIVITIES.filter((x) => !signInOnly.has(x.id))) for (const id of a.recipients.filter((x) => x in SUBPROCESSORS)) expect(yes, `${id} receives ${a.id} ${a.name}`).toContain(id);
    for (const id of signInOnly) expect(PROCESSOR_ACTIVITIES.find((a) => a.id === id)!.data, id).not.toMatch(/invoice|supplier|payee|amount/i);
    // Each push service a browser may name is a recipient of R21 (cloud/src/headless/push.ts takes no other).
    expect(PROCESSOR_ACTIVITIES.find((a) => a.id === "R21")!.recipients).toEqual(expect.arrayContaining(["google", "apple", "mozilla", "microsoft"]));
    expect(Object.keys(SUBPROCESSORS).filter((id) => !yes.includes(id)).sort()).toEqual(["apple", "callmebot", "discord", "mozilla", "telegram"]);
  });

  it("a no is held to the code as well: only the files read for it reach that service, and GitHub's machines, which export the database, are a yes", () => {
    // Each file was read for what it sends. A new one that names the host fails here: read it, then change the answer or the list.
    const HOSTS: Record<string, { host: RegExp; read: string[] }> = {
      apple: { host: /push\.apple\.com|appleid\.apple\.com/, read: ["cloud/src/copiesElsewhere.ts", "cloud/src/headless/push.ts", "cloud/src/oidc.ts", "cloud/src/whoGets.ts", "worker/src/webPush.ts"] }, // whoGets and copiesElsewhere name the host, and call nobody there
      mozilla: { host: /push\.services\.mozilla\.com/, read: ["cloud/src/copiesElsewhere.ts", "cloud/src/headless/push.ts", "cloud/src/whoGets.ts", "worker/src/webPush.ts"] },
      telegram: { host: /api\.telegram\.org/, read: ["worker/src/pilotDesk.ts"] },
      callmebot: { host: /api\.callmebot\.com/, read: ["worker/src/pilotDesk.ts"] },
      discord: { host: /discord(app)?\.com/, read: ["worker/src/pilotDesk.ts"] },
    };
    expect(Object.keys(HOSTS).sort()).toEqual(Object.entries(SUBPROCESSORS).filter(([, s]) => !s.reaches_invoices).map(([id]) => id).sort());
    const files = ["src", "cloud/src", "worker/src"].flatMap((d) => (readdirSync(d, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts")).map((f) => `${d}/${f.replaceAll("\\", "/")}`));
    const text = files.map((f) => [f, readFileSync(f, "utf8").replace(/^\s*(\/\/|\*).*$/gm, "")] as const);
    for (const [id, h] of Object.entries(HOSTS)) expect(text.filter(([f, s]) => h.host.test(s) && f !== "src/compliance/dpaSubprocessors.ts").map(([f]) => f).sort(), id).toEqual(h.read);
    // What Apple's servers carry for Purser Cloud: a count and fixed words, whatever waits.
    expect(JSON.parse(pushPayload(3))).toStrictEqual({ title: "Purser", body: "3 waiting for your Face ID", tag: "purser-waiting" });
    expect(readFileSync("cloud/src/headless/push.ts", "utf8").match(/encryptPush\((?!plain)[^;]*;/g)).toEqual(["encryptPush(payload, d.p256dh, d.auth);"]);
    // Two send one: what waits, as that count; and a colleague's question (cloud/src/askKey.ts), in fixed sentences with no name, payee, amount or invoice.
    expect(readFileSync("cloud/src/headless/push.ts", "utf8").match(/await pushOne\([^;]*?, db, s, (.*?), (?:m\.ttl|3600), now\)/g)?.map((m) => /, db, s, (.*?), (?:m\.ttl|3600), now/.exec(m)![1])).toEqual(["JSON.stringify({ title: m.title, body: m.body, url: m.url })", "pushPayload(waiting)"]);
    const callers = text.filter(([f, s]) => f !== "cloud/src/headless/push.ts" && /import \{[^}]*\bpushTo\b[^}]*\} from "[^"]*headless\/push\.js"/.test(s)), asked = callers.flatMap(([, s]) => [...s.matchAll(/\bpushTo\(.*?\{ title: "Purser", body: (.*?), url(?:,|: "\/key",) ttl:/g)].map((m) => m[1]!));
    expect(callers.map(([f]) => f)).toEqual(["cloud/src/askKey.ts"]);
    expect(asked).toHaveLength((callers[0]![1].match(/\bpushTo\(/g) ?? []).length);
    for (const b of asked) expect(b.replace(/\$\{late \? "[^"$]*" : "[^"$]*"\}/g, ""), b).toMatch(/^nl \? (?:"[^"$]*"|`[^`$]*`) : (?:"[^"$]*"|`[^`$]*`)$/);
    const exporting = readdirSync(".github/workflows").filter((f) => /\bd1 export\b/.test(readFileSync(`.github/workflows/${f}`, "utf8")));
    if (exporting.length) expect(SUBPROCESSORS.github.reaches_invoices, exporting.join()).toBe(true);
  });

  it("one that an invoice cannot reach is on the list and does not close the gate", async () => {
    await recordTestAgreement(c.env.sql, T.id, c.clock.now);
    for (const id of DPA_SUBPROCESSORS.filter((x) => !GATE_SUBPROCESSORS.includes(x))) await c.env.sql.run("DELETE FROM subprocessor_agreements WHERE provider = ?", [id]);
    expect(await state(T)).toBe("open");
    const l = await list() as { items: { id: string; missing: string | null; needed?: boolean; why?: string }[]; missing: number };
    expect(l.missing).toBe(0);
    expect(l.items.find((x) => x.id === "discord")).toMatchObject({ needed: false, missing: expect.stringMatching(/Discord/), why: SUBPROCESSORS.discord.why });
    expect(l.items.find((x) => x.id === "airwallex")).toMatchObject({ needed: true });
    await recordTestAgreement(c.env.sql, T.id, c.clock.now);
  });

  it("nothing recorded: practice only; each missing one refuses by itself and is named, in English and Dutch", async () => {
    const all = await c.env.sql.all<Record<string, string>>("SELECT * FROM subprocessor_agreements");
    expect(all).toHaveLength(DPA_SUBPROCESSORS.length);
    await c.env.sql.run("DELETE FROM subprocessor_agreements");
    await closed(T, "subprocessor_agreement_missing", /agreement with Airwallex/);
    expect((await c.req("POST", "/v1/sandbox/generate", { key: T.session, body: { pack: "mixed", n: 1, seed: "sub" } })).status).toBe(201);
    await recordTestAgreement(c.env.sql, T.id, c.clock.now);
    expect(await state(T)).toBe("open");
    for (const p of personalDataRecipients().filter((x) => GATE_SUBPROCESSORS.includes(x.id))) {
      await c.env.sql.run("UPDATE subprocessor_agreements SET withdrawn_at = 'x' WHERE provider = ?", [p.id]);
      await expect(requireOwnInvoicesOpen(c.env.sql, T.id, c.clock.now), p.id).rejects.toMatchObject({ status: 403, code: "subprocessor_agreement_missing", message: SUBPROCESSOR_MISSING(p.name) });
      expect(NL_PATTERNS.map(([re, to]) => [new RegExp(re).exec(SUBPROCESSOR_MISSING(p.name)), to] as const).find(([m]) => m)?.[0]?.[1], p.name).toBe(p.name);
      await c.env.sql.run("UPDATE subprocessor_agreements SET withdrawn_at = NULL WHERE provider = ?", [p.id]);
    }
    expect(await state(T)).toBe("open");
  }, 60_000);

  it("a service that would touch the invoice and is not in the annex needs one too", async () => {
    expect(DPA_SUBPROCESSORS).not.toContain("aws-bedrock");
    useBedrockSetting(true);
    try { expect(await state(T)).toBe("subprocessor_agreement_missing"); expect(await list()).toMatchObject({ missing: 1, items: expect.arrayContaining([expect.objectContaining({ id: "aws-bedrock", needed: true })]) }); } finally { useBedrockSetting(false); }
    expect(await state(T)).toBe("open");
  });

  it("only a person records one, whole: who, which document, its date, who read it; it is in the platform's log, without the reader's name", async () => {
    await c.env.sql.run("DELETE FROM subprocessor_agreements WHERE provider = 'resend'");
    const byKey = await record("resend", full, A.key, A.keyUp);
    expect([byKey.status, byKey.json.code]).toEqual([403, "agreement_person"]);
    expect((await record("resend", full, A.session, null)).json.code).toBe("admin_step_up_required");
    for (const own of [T.session, T.key]) expect((await record("resend", full, own, null)).status).toBeGreaterThanOrEqual(401);
    for (const bad of [{ ...full, confirmed: false }, { ...full, counterparty: "" }, { ...full, document: " " }, { ...full, agreed_on: "soon" }, { ...full, agreed_on: "2099-01-01" }, { ...full, read_by: undefined }, { ...full, extra: 1 }]) expect((await record("resend", bad)).status, JSON.stringify(bad)).toBe(400);
    for (const id of ["nobody", "elevenlabs", "constructor"]) expect((await record(id)).status, id).toBe(404);
    const before = await list();
    expect(before.missing).toBe(1);
    expect(before.items.find((x) => x.id === "resend")).toMatchObject({ name: "Resend", agreement: null, missing: expect.stringMatching(/Resend/) });
    expect(await state(T)).toBe("subprocessor_agreement_missing");
    const ok = await record("resend");
    expect(ok.status, JSON.stringify(ok.json)).toBe(201);
    expect(ok.json).toMatchObject({ missing: 0, agreement: { counterparty: "Example Ltd", document: full.document, agreed_on: "2026-11-02", read_by: "Test Reader", recorded_by: "platform:gate-records-admin" } });
    expect(await state(T)).toBe("open");
    const audit = JSON.stringify(await c.env.sql.all("SELECT * FROM security_log"));
    expect(audit).toContain("subprocessor");
    expect(audit).not.toContain("Test Reader");
  }, 60_000);

  it("one that ends is withdrawn by a person: it closes the gate for every company, and its row stays", async () => {
    const off = (key?: string, up?: string | null) => admin("POST", "/v1/admin/subprocessor-agreements/resend/withdraw", { confirmed: true }, key, up);
    expect((await off(A.key, A.keyUp)).json.code).toBe("agreement_person");
    expect(await state(T)).toBe("open");
    expect((await off()).json).toMatchObject({ missing: 1, agreement: { withdrawn_at: c.clock.now.toISOString(), read_by: "Test Reader" } });
    expect(await state(T)).toBe("subprocessor_agreement_missing");
    expect((await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM subprocessor_agreements WHERE provider = 'resend'"))!.n).toBe(1);
    expect((await admin("POST", "/v1/admin/subprocessor-agreements/twilio-x/withdraw", { confirmed: true })).status).toBe(404);
    expect((await record("resend")).status).toBe(201);
    expect(await state(T)).toBe("open");
  }, 60_000);

  it("a table that cannot be read closes the gate", async () => {
    await c.env.sql.run("ALTER TABLE subprocessor_agreements RENAME TO sub_away");
    try { await expect(state(T)).rejects.toThrow(/no such table/); } finally { await c.env.sql.run("ALTER TABLE sub_away RENAME TO subprocessor_agreements"); }
  });
});

describe("every refusal of the gate is known everywhere", () => {
  const page = (nl: boolean) => new Function("NL", `${AGREEMENT_JS}\nreturn { agClosed, agGate };`)(nl) as { agClosed: (m: unknown) => boolean; agGate: (m: unknown, k: string) => string };
  it("the company's pages say each one, in English and Dutch, and open is the only answer that is not closed", () => {
    for (const nl of [false, true]) for (const code of GATE_CODES) {
      expect(page(nl).agClosed({ own_invoices: code }), code).toBe(true);
      expect(page(nl).agGate({ own_invoices: code }, "g_page"), code).not.toMatch(/g_why|\{why\}/);
      expect(AGREEMENT_WORDS[nl ? "nl" : "en"]).toHaveProperty(`g_why_${code}`);
    }
    expect(page(false).agClosed({ own_invoices: "open" })).toBe(false);
    expect(page(false).agClosed({ own_invoices: "a_new_reason" })).toBe(true);
  });
  it("says it in Dutch too", () => {
    for (const s of [AGREEMENT_DRAFT, AGREEMENT_WITHDRAWN, LEAK_CONTACT_MISSING]) expect(NL_EXACT[s]).toMatch(/oefenfacturen/);
  });
});
