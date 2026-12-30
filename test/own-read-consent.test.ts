// The second door for a pilot company's own invoice (29 Dec 2026; cloud/src/ownReadConsent.ts, docs/pilot/agreement-gate.md):
// an owner ticks that Purser and Claude may read it, and an upload in the portal passes although the signed agreement is not on
// record. The refusals first: who cannot tick, every other way in, and every moment the door is shut again.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setFreeze } from "../cloud/src/platformFreeze.js";
import { fileMail } from "../cloud/src/edge/inbox.js";
import { receiveEmail } from "../cloud/src/mail.js";
import { ownReadText, OWN_READ_HASHES, OWN_READ_SCHEMA, OWN_READ_TEXT, ownReadState, requireOwnUploadOpen, standingConsent, type OwnReadLanguage } from "../cloud/src/ownReadConsent.js";
import { PILOT_TERMS, requireOwnInvoicesOpen, useBedrockSetting, withdrawAgreement } from "../cloud/src/pilotAgreement.js";
import { PRIVACY_NOTICE, purgeExpired } from "../cloud/src/privacy.js";
import { sessionToken } from "../cloud/src/auth.js";
import { recordSession } from "../cloud/src/sessions.js";
import type { TransferRow } from "../src/compliance/transferRecord.js";
import { EN } from "./fakes/apInvoices.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";
import { addPerson, ORIGIN, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { recordTestAgreement } from "./support/pilotAgreement.js";

let c: TestCloud, A: TestTenant, B: TestTenant, pdf: Buffer;
const V = OWN_READ_TEXT.version;
const pilot = (slug: string) => c.tenant(slug, { pilot: true, agreement: false });
const tick = (key: string, body: object = { version: V, language: "nl" }) => c.req("POST", "/v1/company/own-read", { key, body });
const back = (key: string) => c.req("POST", "/v1/company/own-read/withdraw", { key });
const upload = (key: string, bytes: Buffer = pdf, filename = "invoice.pdf") => c.req("POST", "/v1/engine/documents", { key, body: { filename, mime: "application/pdf", base64: bytes.toString("base64") } });
const invoices = async (t: TestTenant) => (await c.env.engine!(t.id).invoices()).length;
const n = async (q: string, ...p: string[]) => Number((await c.env.sql.first<{ n: number }>(q, p))!.n);
const counted = (t: TestTenant) => n("SELECT COALESCE(SUM(n), 0) AS n FROM intake_counts WHERE tenant_id = ?", t.id);
const rows = (t: TestTenant) => n("SELECT COUNT(*) AS n FROM own_read_consents WHERE tenant_id = ?", t.id);
const state = async (key: string) => (await c.req("GET", "/v1/me", { key })).json.own_read as Awaited<ReturnType<typeof ownReadState>>;
const refused = (r: { status: number; json: { code?: string; error?: string } }, code = "agreement_missing", status = 403) => expect([r.status, r.json.code], JSON.stringify(r.json).slice(0, 300)).toEqual([status, code]);
/** Refused, and nothing of the file is anywhere: not filed, not stored, not counted. */
const nothing = async (t: TestTenant, r: Awaited<ReturnType<typeof upload>>, code = "agreement_missing", status = 403) => {
  refused(r, code, status);
  expect([await invoices(t), await counted(t), await n("SELECT COALESCE(SUM(documents), 0) AS n FROM storage_use WHERE tenant_id = ?", t.id).catch(() => 0)]).toEqual([0, 0, 0]);
};

beforeAll(async () => { c = testCloud({ engine: true }); A = await pilot("tick-a"); B = await pilot("tick-b"); pdf = await pdfOf(EN); }, 120_000);
afterAll(() => c.close());

describe("the words that are ticked", () => {
  it("each version has its committed hash: a changed word is a new version", () => {
    const sha = (l: OwnReadLanguage) => createHash("sha256").update(ownReadText(l), "utf8").digest("hex");
    // Changed a word? Raise OWN_READ_TEXT.version and add these two; never edit an older entry.
    expect({ [V]: { en: sha("en"), nl: sha("nl") } }).toEqual({ [V]: OWN_READ_HASHES[V] });
    // Every version ever shown, as it was committed: a line is added here, never changed.
    expect(OWN_READ_HASHES).toEqual({ "1": { en: "c28bfa9d6d5dd6bd4eb305d954055521911e7fc808d9b557fe0a7337ec626778", nl: "ed5bccaa75139217b2e6e65f69ad2abf9f3e3e2bbbcece45d23cafff020c1c2e" } });
  });
  it("names every service that would touch the invoice, says that it is no agreement, and claims no lawyer", () => {
    for (const l of ["en", "nl"] as const) {
      const w = ownReadText(l);
      for (const s of ["Cloudflare", "Anthropic", "Resend", "Twilio"]) expect(w, `${l} ${s}`).toContain(s);
      expect(w).toMatch(l === "en" ? /not a signed agreement/ : /geen getekende overeenkomst/);
      expect(w).not.toMatch(/\u2014|lawyer|jurist|bank\b.*safe/i);
      for (const line of [OWN_READ_TEXT[l].also, ...OWN_READ_TEXT[l].lines]) for (const s of line.split(/(?<=\.)\s/)) expect(s.split(/\s+/).length, s).toBeLessThanOrEqual(12);
    }
    expect(OWN_READ_TEXT.en.links).toHaveLength(OWN_READ_TEXT.nl.links.length);
  });
  it("the table is the same in the code, the migration and the first schema", () => {
    for (const f of ["0159_own_read_consents", "0001_init"]) expect(readFileSync(`cloud/migrations/${f}.sql`, "utf8")).toContain(`${OWN_READ_SCHEMA};`);
  });
});

describe("who may tick it", () => {
  it("only an owner in person: no key, no clerk, no CFO, no linked account, no look around, and never with a hash of their own", async () => {
    const T = await pilot("tick-who");
    const clerk = await addPerson(c, "tick-who", T.session, "clerk", "Kim Clerk"), cfo = await addPerson(c, "tick-who", T.session, "cfo", "Chris CFO");
    expect((await tick(T.key)).status).toBe(403);
    const token = (await c.req("POST", "/v1/claude/connectors", { key: T.session, body: { name: "Our AI", submit: true } })).json.token as string;
    expect((await tick(token)).status).toBe(403);
    for (const p of [clerk, cfo]) expect((await tick(p.session)).status).toBe(403);
    const gen = (await c.env.sql.first<{ session_gen: number }>("SELECT session_gen FROM users WHERE tenant_id = ? AND id = ?", [T.id, T.owner]))!.session_gen;
    const sid = await recordSession(c.env.sql, { tenantId: T.id, userId: T.owner, userAgent: null, ip: null, now: c.clock.now, expiresAt: new Date(c.clock.now.getTime() + 600_000) });
    const linked = await sessionToken(c.env.sessionSecret, { tenantId: T.id, userId: T.owner, role: "owner", gen, via: "oidc", sid }, c.clock.now);
    refused(await tick(linked), "passkey_required");
    for (const bad of [{ version: V }, { version: V, language: "de" }, { version: V, language: "nl", sha256: "a".repeat(64) }, { version: V, language: "nl", user: clerk.id }, {}]) expect((await tick(T.session, bad)).status).toBe(400);
    refused(await tick(T.session, { version: "0", language: "nl" }), "own_read_text", 409);
    // Nor takes it back.
    expect((await back(T.key)).status).toBe(403); expect((await back(clerk.session)).status).toBe(403);
    expect(await rows(T)).toBe(0);
    expect(await n("SELECT COUNT(*) AS n FROM security_events WHERE tenant_id = ? AND kind LIKE 'own_read%'", T.id)).toBe(0);
    // What each is told: the owner may, the clerk asks the owner, a key is told nothing.
    expect(await state(T.session)).toEqual({ state: "ask", may: true, version: V, given_at: null, mine: false });
    expect(await state(clerk.session)).toMatchObject({ state: "ask", may: false });
    expect(await state(linked)).toMatchObject({ state: "ask", may: true });
    expect(await state(T.key)).toBeNull();
  }, 60_000);

  it("the pilot key alone, before a passkey: neither the tick nor a file", async () => {
    const T = await c.tenant("tick-starter", { sandbox: true, bare: true, agreement: false });
    refused(await tick(T.starter), "forbidden");
    const s = (await c.req("POST", "/v1/auth/starter", { key: T.starter, body: { terms: PILOT_TERMS.version, privacy_notice: PRIVACY_NOTICE.version } })).json.session as string;
    refused(await tick(s), "passkey_required"); refused(await upload(s), "passkey_required");
    expect(await state(s)).toMatchObject({ state: "ask", may: true }); expect(await rows(T)).toBe(0);
  }, 60_000);

  it("only for a sandbox company: an ordinary one keeps the agreement", async () => {
    const O = await c.tenant("tick-ordinary", { agreement: false });
    refused(await tick(O.session), "not_sandbox"); expect(await state(O.session)).toBeNull(); await nothing(O, await upload(O.session));
  }, 60_000);
});

describe("with the tick", () => {
  it("the same upload goes in, for this company only, once, and the record holds no word of it", async () => {
    await nothing(A, await upload(A.session));
    const given = await tick(A.session);
    expect(given.status, JSON.stringify(given.json)).toBe(200);
    expect(given.json.own_read).toEqual({ state: "given", may: true, version: V, given_at: c.clock.now.toISOString(), mine: true });
    expect(await c.env.sql.all("SELECT * FROM own_read_consents")).toEqual([{ tenant_id: A.id, user_id: A.owner, text_version: V, language: "nl", text_sha256: OWN_READ_HASHES[V]!.nl, given_at: c.clock.now.toISOString(), withdrawn_at: null, withdrawn_by: null }]);
    // Ticked twice is once.
    await tick(A.session);
    const events = await c.env.sql.all<{ actor: string; detail_json: string }>("SELECT actor, detail_json FROM security_events WHERE tenant_id = ? AND kind = 'own_read.consent_given'", [A.id]);
    expect(events.map((e) => [e.actor, JSON.parse(e.detail_json)])).toEqual([[A.owner, { text_version: V, language: "nl", text_sha256: OWN_READ_HASHES[V]!.nl }]]);

    const real = await pdfOf(EN.replace("Bergtex Textil GmbH", "Rietveen Dakwerken B.V.").replace(/^VAT ID.*$/m, "").replace("DE89 3704 0044 0532 0130 00", "NL02 ABNA 0123 4567 89").replace("COBADEFFXXX", "ABNANL2A"));
    const up = await upload(A.session, real);
    expect(up.status, JSON.stringify(up.json).slice(0, 300)).toBe(200);
    // A real account is never paid in the pilot, tick or no tick.
    const inv = up.json.invoice as { status: string; findings: { code: string }[] };
    expect(inv.status).toBe("blocked"); expect(inv.findings.map((f) => f.code)).toContain("sandbox_real_iban");
    expect((await upload(A.session, real, "again.pdf")).json.kind).toBe("duplicate_document");
    expect([await invoices(A), await counted(A)]).toEqual([1, 1]);
    // Another company's tick opens nothing here, and a clerk of the same company works under the owner's.
    await nothing(B, await upload(B.session, real)); expect(await state(B.session)).toMatchObject({ state: "ask", given_at: null });
    const clerk = await addPerson(c, "tick-a", A.session, "clerk", "Kim Clerk");
    expect((await upload(clerk.session, real)).json.kind).toBe("duplicate_document"); expect(await state(clerk.session)).toMatchObject({ state: "given", may: false, mine: false });
    // The gate itself says what it said: nothing else opened.
    expect((await c.req("GET", "/v1/me", { key: A.session })).json.own_invoices).toBe("agreement_missing");
  }, 120_000);

  it("every other way in still asks for the agreement", async () => {
    const T = await pilot("tick-ways"); expect((await tick(T.session)).status).toBe(200);
    const typed = { supplier: { name: "Stockline Data GmbH", iban: "DE02120300000000202051", bic: "BYLADEM1001", street: "Datenallee 12", city: "10115 Berlin", language: "en" }, invoice_no: "STO-T-1", issue_date: "2026-11-02", due_date: "2026-12-02", lines: [{ description: "Licence", quantity: 1, unit_price: "890.00" }], vat_rate: 0, vat_case: "reverse_charge" };
    const up = async () => stepUpHeaders(c, T.session, T.ownerPasskey), post = async (path: string, type: string, body: string) => { const r = await c.fetch(`${ORIGIN}${path}`, { method: "POST", headers: { authorization: `Bearer ${T.session}`, "content-type": type, origin: ORIGIN }, body }); return { status: r.status, json: await r.json() as { code?: string } }; };
    // The same route with a key of the company, also one that may do everything.
    refused(await upload(T.key));
    refused(await c.req("POST", "/v1/sandbox/invoices", { key: T.session, body: typed }));
    const ai = (await c.req("POST", "/v1/claude/connectors", { key: T.session, body: { name: "Our AI", submit: true } })).json.token as string;
    refused(await c.req("POST", "/v1/ai/invoices", { key: ai, body: typed }));
    const agent = (await c.req("POST", "/v1/a2a/counterparties", { key: T.session, body: { supplier_name: "Stockline Data GmbH" }, headers: await up() })).json.api_key as string;
    expect((await c.req("POST", "/v1/a2a", { key: agent, body: { jsonrpc: "2.0", id: 1, method: "message/send", params: { message: { role: "user", messageId: "m-1", kind: "message", parts: [{ kind: "data", data: { skill: "invoice_submit", invoice: typed } }] } } } })).json.result).toBeUndefined();
    const asks = (await c.req("POST", "/v1/keys", { key: T.session, body: { name: "asks", scopes: ["read", "propose"] } })).json.api_key as string;
    refused(await c.req("POST", "/v1/headless/asks", { key: asks, body: { kind: "payment", terms: { extracted: { supplier_name: "Stockline Data GmbH", iban: "DE02120300000000202051", amount_cents: 89_000, currency: "EUR", invoice_no: "STO-T-2", due_date: "2026-12-02", memo: "licence" } } } }));
    refused(await c.req("POST", "/v1/shadow/import", { key: T.session, body: { csv: "invoice_no,amount,date\nBT-3,50.00,2026-11-21\n" } }));
    refused(await c.req("POST", "/v1/suppliers/import", { key: T.session, body: { csv: "name,iban,country\nAcme BV,4300,NL\n" }, headers: await up() }));
    refused(await post("/v1/engine/shadow", "text/csv", "vendor,invoice_no,amount\nA,1,10.00\n"));
    refused(await post("/v1/engine/bank-statements", "application/xml", "<Document/>"));
    refused(await c.req("GET", "/v1/mail", { key: T.session }), (await c.req("GET", "/v1/mail", { key: B.session })).json.code as string);
    // Mail: at the door, and one that was already waiting.
    const said: string[] = [], raw = new Uint8Array(emlWith(pdf));
    expect((await receiveEmail(c.env.sql, c.env.blobs, { from: "accounts@supplier.example", to: "tick-ways@in.cloud.test", raw, rawSize: raw.length, setReject: (r) => { said.push(r); } }, { domain: "in.cloud.test", now: c.clock.now })).queued).toBe(false); expect(said).toHaveLength(1);
    await c.env.blobs.put(`t/${T.id}/mail/old.eml`, raw); await c.env.sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status, note) VALUES (?, 'm_t', ?, ?, 10, ?, 'queued', NULL)", [T.id, `t/${T.id}/mail/old.eml`, "a".repeat(64), c.clock.now.toISOString()]);
    expect(await fileMail({ sql: c.env.sql, blobs: c.env.blobs, engine: c.env.engine! }, { tenant_id: T.id, mail_id: "m_t" }, 1)).toMatchObject({ outcome: "waiting" });
    // Nothing of all that is here, and the gate everybody else asks says what it said, also after an upload that passed.
    // (Reading one again asks that gate too: test/correct-reading-routes.test.ts.)
    expect(await invoices(T)).toBe(0); expect((await upload(T.session)).status).toBe(200);
    await expect(requireOwnInvoicesOpen(c.env.sql, T.id, c.clock.now)).rejects.toMatchObject({ code: "agreement_missing" });
  }, 120_000);

  it("one route asks the second door, and nobody else in the cloud's code", () => {
    const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(d, f.name)) : f.name.endsWith(".ts") ? [join(d, f.name)] : []));
    const uses = files("cloud/src").filter((f) => /requireOwnUploadOpen\(/.test(readFileSync(f, "utf8"))); expect(uses.sort()).toEqual(["cloud/src/engine/routes.ts", "cloud/src/ownReadConsent.ts"]);
    const r = readFileSync("cloud/src/engine/routes.ts", "utf8"); expect(r.match(/requireOwnUploadOpen\(/g)).toHaveLength(1);
    const route = r.slice(r.indexOf('path: "/v1/engine/documents"'), r.indexOf('path: "/v1/engine/slo"')); expect(route).toContain("requireOwnUploadOpen("); expect(route.indexOf("await open();")).toBeLessThan(route.indexOf("e.upload("));
    // A gate of its own is handed to the count in that route alone: for the file, and for each further invoice of an e-mail.
    expect(files("cloud/src").flatMap((f) => [...readFileSync(f, "utf8").matchAll(/await reserveIntake\([^;]*, open\)/g)].map(() => f))).toEqual(["cloud/src/engine/routes.ts", "cloud/src/engine/routes.ts"]);
  });
});

describe("the door is shut again", () => {
  const opened = async (slug: string) => { const t = await pilot(slug); expect((await tick(t.session)).status).toBe(200); return t; };

  it("the moment the tick is withdrawn, by any owner, also while a file is on its way; what is here stays", async () => {
    const T = await opened("shut-back"); const first = await upload(T.session); expect(first.status).toBe(200);
    const two = await addPerson(c, "shut-back", T.session, "owner", "Olga Owner"); await tick(two.session, { version: V, language: "en" }); expect(await rows(T)).toBe(2);
    // The second owner's press takes both back: no older tick keeps it open.
    c.clock.now = new Date(c.clock.now.getTime() + 1000);
    expect((await back(two.session)).json.own_read).toMatchObject({ state: "ask", given_at: null });
    const other = await pdfOf(EN.replace(/INV[^\s]*/i, "INV-OTHER-2"));
    refused(await upload(T.session, other)); refused(await upload(two.session, other)); expect([await invoices(T), await counted(T)]).toEqual([1, 1]);
    // Twice is once, and the events say who.
    await back(T.session);
    expect(await c.env.sql.all("SELECT actor FROM security_events WHERE tenant_id = ? AND kind = 'own_read.consent_withdrawn'", [T.id])).toEqual([{ actor: two.id }]);
    // Asked again, ticked again, open again.
    expect((await tick(T.session)).json.own_read).toMatchObject({ state: "given", mine: true });
    // Withdrawn after the file was counted and before the engine takes it: refused, and the count is given back.
    const run = c.env.sql.run.bind(c.env.sql); let hit = false;
    c.env.sql.run = async (q, p) => { const r = await run(q, p); if (!hit && /UPDATE intake_counts SET n = n \+ 1/.test(q)) { hit = true; await run("UPDATE own_read_consents SET withdrawn_at = ? WHERE tenant_id = ?", [c.clock.now.toISOString(), T.id]); } return r; };
    try { refused(await upload(T.session, other)); } finally { c.env.sql.run = run; }
    expect([hit, await invoices(T), await counted(T)]).toEqual([true, 1, 1]);
  }, 120_000);

  it("when the text is another one than today's, or its hash is not the committed one", async () => {
    const T = await opened("shut-text"), set = (k: string, v: string) => c.env.sql.run(`UPDATE own_read_consents SET ${k} = ? WHERE tenant_id = ?`, [v, T.id]);
    await set("text_version", "0"); expect(await state(T.session)).toMatchObject({ state: "ask", given_at: null }); await nothing(T, await upload(T.session));
    await set("text_version", V); await set("text_sha256", "a".repeat(64)); await nothing(T, await upload(T.session));
    expect((await tick(T.session)).status).toBe(200); expect((await upload(T.session)).status).toBe(200);
  }, 60_000);

  it("when who ticked it is no owner any more", async () => {
    const T = await opened("shut-owner"), set = (q: string) => c.env.sql.run(q, [T.id]);
    expect(await standingConsent(c.env.sql, T.id)).not.toBeNull();
    await set("UPDATE users SET role = 'viewer' WHERE tenant_id = ?"); expect(await standingConsent(c.env.sql, T.id)).toBeNull();
    await set("UPDATE users SET role = 'owner', erased_at = '2026-01-01' WHERE tenant_id = ?"); expect(await standingConsent(c.env.sql, T.id)).toBeNull();
    await set("UPDATE users SET erased_at = NULL WHERE tenant_id = ?"); await c.env.sql.run("INSERT INTO people_access (tenant_id, user_id, deactivated_at, updated_at) VALUES (?, ?, 'x', 'x') ON CONFLICT (tenant_id, user_id) DO UPDATE SET deactivated_at = 'x'", [T.id, T.owner]);
    expect(await standingConsent(c.env.sql, T.id)).toBeNull();
  }, 60_000);

  it("when the pilot has ended, its invoices are used, Purser stands still, or the company is closed", async () => {
    const T = await opened("shut-end"), now = c.clock.now; await c.req("GET", "/v1/pilot", { key: T.session });
    await c.env.sql.run("UPDATE company_modes SET invoice_quota = 0 WHERE tenant_id = ?", [T.id]); await nothing(T, await upload(T.session), "invoice_quota", 429);
    await c.env.sql.run("UPDATE company_modes SET invoice_quota = 100 WHERE tenant_id = ?", [T.id]);
    await c.env.sql.run("UPDATE pilot_window SET ends_at = ? WHERE tenant_id = ?", [new Date(now.getTime() - 1000).toISOString(), T.id]); await nothing(T, await upload(T.session), "pilot_ended");
    await c.env.sql.run("UPDATE pilot_window SET ends_at = ? WHERE tenant_id = ?", [new Date(now.getTime() + 86_400_000).toISOString(), T.id]);
    await setFreeze(c.env.sql, { on: true, by: "platform:test", reason: "drill", now });
    try {
      await nothing(T, await upload(T.session), "platform_frozen", 503); expect((await tick(T.session)).status).toBe(503);
      // Taking it back works all the same: it only closes.
      expect((await back(T.session)).status).toBe(200);
    } finally { await setFreeze(c.env.sql, { on: false, by: "platform:test", reason: "drill", now }); }
    await tick(T.session); await c.env.sql.run("UPDATE tenants SET closed_at = ? WHERE id = ?", [now.toISOString(), T.id]);
    expect((await upload(T.session)).status).toBe(401);
    await expect(requireOwnUploadOpen(c.env.sql, T.id, { kind: "session", user: T.owner, scopes: new Set(["ap", "admin"]) }, now)).rejects.toMatchObject({ code: "agreement_missing" });
  }, 120_000);

  it("when Purser withdrew the agreement itself, or the register does not record a service that would touch the invoice", async () => {
    const T = await opened("shut-paper"), who = { kind: "session" as const, user: T.owner, scopes: new Set(["ap", "admin"] as const) };
    // Purser's own paper with a service is not on record here (nothing is), and the words name the services: that alone does not shut it.
    await c.env.sql.run("UPDATE subprocessor_agreements SET withdrawn_at = 'x'"); expect(await requireOwnUploadOpen(c.env.sql, T.id, who, c.clock.now)).toBe("consent");
    const full: TransferRow = { contracting_entity: "Example Ltd", entity_country: "IE", data_country: "US", dpf_checked: "2026-11-01: not listed", mechanism: "SCCs", links: ["https://example.com/dpa"], checked: "2026-11-01", read_by: "a person" };
    const reg = (over: Record<string, TransferRow | undefined>) => new Map<string, TransferRow | undefined>(Object.entries({ cloudflare: full, anthropic: full, ...over }));
    expect(await requireOwnUploadOpen(c.env.sql, T.id, who, c.clock.now, reg({}))).toBe("consent");
    for (const id of ["cloudflare", "anthropic"]) for (const row of [undefined, { ...full, mechanism: "none recorded" }]) {
      await expect(requireOwnUploadOpen(c.env.sql, T.id, who, c.clock.now, reg({ [id]: row })), id).rejects.toMatchObject({ status: 403, code: "transfer_record_missing" });
      expect(await ownReadState(c.env.sql, T.id, { kind: "session", user: T.owner, role: "owner" }, c.clock.now, reg({ [id]: row }))).toMatchObject({ state: "closed" });
    }
    await recordTestAgreement(c.env.sql, T.id, c.clock.now); expect(await requireOwnUploadOpen(c.env.sql, T.id, who, c.clock.now)).toBe("agreement");
    await withdrawAgreement(c.env.sql, T.id, "platform:test", c.clock.now); await nothing(T, await upload(T.session), "agreement_withdrawn"); refused(await tick(T.session), "agreement_withdrawn"); expect(await state(T.session)).toMatchObject({ state: "closed" });
    // The transfer row counts for an ordinary call as well: a key or a look around never reaches this far.
    for (const w of [{ ...who, kind: "key" as const }, { ...who, via: "starter" as const }, { ...who, via: "oidc" as const }, { ...who, scopes: new Set(["read"] as const) }]) await expect(requireOwnUploadOpen(c.env.sql, B.id, w, c.clock.now)).rejects.toMatchObject({ code: "agreement_missing" });
  }, 120_000);
});

describe("an e-mail as the file", () => {
  /** One e-mail with an invoice in each of its attachments. */
  const mailOf = (pdfs: Buffer[]) => Buffer.from(["From: Accounts <accounts@supplier.example>", "To: payables@firm.example", "Subject: Invoices", "Date: Mon, 02 Nov 2026 09:00:00 +0100", "MIME-Version: 1.0", 'Content-Type: multipart/mixed; boundary="b1"', "", "--b1", "Content-Type: text/plain", "", "Attached.", "",
    ...pdfs.flatMap((b, i) => ["--b1", `Content-Type: application/pdf; name="i${i}.pdf"`, `Content-Disposition: attachment; filename="i${i}.pdf"`, "Content-Transfer-Encoding: base64", "", b.toString("base64").replace(/.{76}/g, "$&\r\n"), ""]), "--b1--", ""].join("\r\n"));
  const three = async () => mailOf(await Promise.all([1, 2, 3].map((k) => pdfOf(EN.replaceAll("BTX-2026-21", `BTX-2026-3${k}`)))));

  it("the tick says \"this invoice\": a mail with others' words and more invoices keeps the agreement", async () => {
    const T = await pilot("tick-eml"); expect((await tick(T.session)).status).toBe(200);
    await nothing(T, await upload(T.session, await three(), "bills.eml"));
    const typed = await c.req("POST", "/v1/engine/documents", { key: T.session, body: { filename: "bills", mime: "message/rfc822", base64: (await three()).toString("base64") } });
    await nothing(T, typed as Awaited<ReturnType<typeof upload>>);
    // The invoice itself goes in as before.
    expect((await upload(T.session)).status).toBe(200);
  }, 60_000);

  it("with the agreement each invoice in it is counted, not the mail once", async () => {
    const T = await pilot("tick-eml-count"); await recordTestAgreement(c.env.sql, T.id, c.clock.now);
    const r = await upload(T.session, await three(), "bills.eml"); expect(r.status, JSON.stringify(r.json).slice(0, 300)).toBe(200);
    const filed = await invoices(T); expect(filed).toBeGreaterThan(1); expect(await counted(T)).toBe(filed);
  }, 60_000);
});

describe("a service the words do not name", () => {
  it("closes the second door: nobody ticked that name", async () => {
    const T = await pilot("tick-named"); expect((await tick(T.session)).status).toBe(200);
    useBedrockSetting(true);
    try { await nothing(T, await upload(T.session)); expect(await state(T.session)).toBeNull(); refused(await tick(T.session), "not_sandbox"); } finally { useBedrockSetting(false); }
    expect((await upload(T.session)).status).toBe(200);
  }, 60_000);
});

describe("what becomes of the record", () => {
  it("is in the company's export and the person's own file, and goes with the company", async () => {
    const T = await pilot("tick-gone"); await tick(T.session, { version: V, language: "en" });
    expect((await c.req("GET", "/v1/export", { key: T.key })).json.own_read_consents).toMatchObject([{ user_id: T.owner, language: "en", text_version: V, withdrawn_at: null }]);
    await c.env.sql.run("UPDATE tenants SET closed_at = '2026-01-01T00:00:00.000Z', purge_after = '2026-01-02' WHERE id = ?", [T.id]);
    await purgeExpired(c.env.sql, c.env.blobs, c.clock.now); expect(await rows(T)).toBe(0); expect(await rows(A)).toBe(1);
  }, 60_000);
});
