// Purser Cloud keeps companies apart. Two companies push real data; with company A's owner key every route is tried
// against company B's objects: nothing of B is ever returned, changed or revoked (another company's object answers
// 404 exactly like a missing one), and B's data is untouched afterwards. The same holds for each company's engine
// (the /v1/engine routes, here on the Node engine of cloud/src/engine/node.ts): B's engine holds an invoice and a
// payment proposal, and A's key and A's signed-in owner reach neither.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ROUTES } from "../cloud/src/app.js";
import { seedTreasury } from "../src/agents/euroBill.js";
import { ingestDocument } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { pushToCloud } from "../src/cloudsync/client.js";
import { openDb } from "../src/db/open.js";
import { postEntry } from "../src/ledger/core.js";
import { EN, NL } from "./fakes/apInvoices.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { pdfOf } from "./fakes/pdf.js";
import { holdChallengeOf } from "../cloud/src/holdActions.js";
import type { DB } from "../src/db/open.js";
import { cloudAssertion, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
const NOW = new Date("2026-11-08T12:00:00Z");

let c: TestCloud;
let dir: string;
let A: TestTenant;
let B: TestTenant;
let bIds: Record<string, string>;
let bSnapshot: string;
let bEngine: string;
const ledgers = new Map<string, DB>();
/** Round 7's routes that end a hold: each takes the person's passkey over that one action's bound confirmation. */
const HOLD_ROUTES: Record<string, (id: string) => { action: string; text: string; other?: string; body: Record<string, unknown> }> = {
  "POST /v1/engine/invoices/{id}/rejection": () => ({ action: "reject", text: "a copy under another name", body: { reason: "a copy under another name" } }),
  "POST /v1/engine/invoices/{id}/release-copy": () => ({ action: "release_copy", other: "AP-0002", text: "called both suppliers on our contract numbers", body: { other: "AP-0002", note: "called both suppliers on our contract numbers" } }),
  "POST /v1/engine/payees/{id}/ask-bank": () => ({ action: "ask_bank", text: "DE89 3704 0044 0532 0130 00", body: { iban: "DE89 3704 0044 0532 0130 00" } }),
};

async function company(text: string, key: string, sub: string) {
  const db = openDb(":memory:");
  const awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  await ingestDocument(db, { dir: join(dir, sub), reader: parserOnly, now: () => NOW }, { bytes: await pdfOf(text), filename: `${sub}.pdf`, source: "upload" });
  postEntry(db, { date: "2026-11-01", description: `${sub} sale`, created_by: "t", lines: [{ account: "1200", debit: 500, currency: "EUR" }, { account: "4000", credit: 500, currency: "EUR" }] }, NOW);
  await pushToCloud(db, { url: "https://cloud.test", key, fetch: c.fetch }, NOW);
}

const snapshot = async (tenantId: string) => {
  const tables = ["invoices", "vendors", "payments", "documents", "ledger_entries", "audit_rows", "users", "api_keys", "inbound_mail", "credentials"];
  const out: Record<string, unknown> = {};
  for (const t of tables) out[t] = await c.env.sql.all(`SELECT * FROM ${t} WHERE tenant_id = ? ORDER BY 1, 2`, [tenantId]);
  return JSON.stringify(out);
};

/** What B's engine holds, as B itself reads it: its invoices with their proposals, and every event so far. */
const engineSnapshot = async () => JSON.stringify([(await c.req("GET", "/v1/engine/invoices", { key: B.key })).json, (await c.req("GET", "/v1/engine/events?limit=200", { key: B.key })).json]);

beforeAll(async () => {
  c = testCloud({ engine: true, onLedger: (t, db) => { ledgers.set(t, db); } });
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "cloud-ten-"));
  A = await c.tenant("alpha");
  B = await c.tenant("bravo");
  await company(EN, A.key, "a");
  await company(NL, B.key, "b");
  // Both runners number their invoices AP-0001: ids are per company, so A's own AP-0001 is A's. Give B's a name A
  // does not have, so the probe below asks for B's object and only B's.
  await c.env.sql.run("UPDATE invoices SET id = 'AP-BRAVO-1' WHERE tenant_id = ?", [B.id]);
  const bInvoice = "AP-BRAVO-1";
  const bKey = (await c.req("POST", "/v1/keys", { key: B.session, body: { name: "bravo reader", scopes: ["read"] } })).json.id as string;
  await c.env.sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status) VALUES (?, 'm_bravo', 't/x/mail/y.eml', 'aa', 1, ?, 'queued')", [B.id, NOW.toISOString()]);
  // B's engine: an invoice of its own, and its payment filed for approval. A's engine holds nothing.
  const up = await c.req("POST", "/v1/engine/documents", { key: B.key, body: { filename: "b-engine.pdf", base64: (await pdfOf(EN)).toString("base64") } });
  const engineInvoice = (up.json.invoice as { id: string }).id;
  const filed = await c.req("POST", `/v1/engine/invoices/${engineInvoice}/pay`, { key: B.key });
  if (filed.status !== 200) throw new Error(`B's engine: ${JSON.stringify(filed.json)}`);
  const payee = (ledgers.get(B.id)!.prepare("SELECT beneficiary_id FROM beneficiaries WHERE name = 'Bergtex Textil GmbH' AND status = 'ACTIVE'").get() as { beneficiary_id: string }).beneficiary_id;
  bIds = { invoice: bInvoice, key: bKey, user: B.owner, mail: "m_bravo", engineInvoice, payee, proposal: (filed.json.proposal as { id: string }).id };
  bSnapshot = await snapshot(B.id);
  bEngine = await engineSnapshot();
});
afterAll(() => { c.close(); rmSync(dir, { recursive: true, force: true }); });

describe("two companies", () => {
  it("each see only their own data in every list", async () => {
    for (const p of ["/v1/invoices", "/v1/vendors", "/v1/payments", "/v1/ledger/entries", "/v1/keys", "/v1/users", "/v1/mail", "/v1/engine/invoices", "/v1/engine/events", "/v1/engine/vault"]) {
      const r = await c.req("GET", p, { key: A.key });
      expect(r.status, p).toBe(200);
      const text = JSON.stringify(r.json);
      expect(text, p).not.toContain(B.id);
      expect(text, p).not.toContain("Zeeland");
      expect(text, p).not.toContain("ZV-4471");
      // B's engine holds Bergtex's invoice; A's engine holds nothing.
      if (p.startsWith("/v1/engine/")) expect(text, p).not.toContain("Bergtex");
    }
    expect((await c.req("GET", "/v1/engine/invoices", { key: A.key })).json).toEqual({ items: [] });
    expect(((await c.req("GET", "/v1/engine/invoices", { key: B.key })).json.items as { id: string }[]).map((i) => i.id)).toEqual([bIds.engineInvoice]);
    const exp = JSON.stringify((await c.req("GET", "/v1/export", { key: A.key })).json);
    expect(exp).not.toContain("Zeeland");
    expect(exp).not.toContain(B.id);
  });

  it("cannot read, change or revoke the other company's objects on any route that names one", async () => {
    // Every route that names an object ({id}); /v1/reports/{name} names a report, not an object. Platform admin routes
    // name a company and need the platform token, never a company's key (test/cloud-recovery.test.ts).
    const withId = ROUTES.filter((r) => r.path.includes("{id}") && r.need !== "platform");
    expect(withId.length).toBeGreaterThanOrEqual(6);
    // The engine's routes that name an invoice or a proposal are in the walk.
    expect(withId.filter((r) => r.path.startsWith("/v1/engine/")).map((r) => `${r.method} ${r.path}`)).toEqual([
      // 26 Dec 2026: a difference with the bank, by its id in the caller's own engine (test/cloud-recon-exceptions.test.ts tries another company's real one).
      "POST /v1/engine/reconciliation/{id}/take", "POST /v1/engine/reconciliation/{id}/sign-off",
      // 30 Nov: the AP clerk's work on a held invoice (a note, a call-back asked for, a call-back recorded).
      "POST /v1/engine/invoices/{id}/notes", "POST /v1/engine/invoices/{id}/callback-request", "POST /v1/engine/invoices/{id}/callback-confirmed",
      // 22 Dec 2026: a person corrects what was read, or has it read again (test/correct-reading-routes.test.ts tries it across companies).
      "POST /v1/engine/invoices/{id}/correction", "POST /v1/engine/invoices/{id}/read-again",
      // 25 Dec 2026: a file the malware scan refused, by its id in the caller's own engine (test/stopped-files.test.ts).
      "POST /v1/engine/stopped-files/{id}/let-in", "POST /v1/engine/stopped-files/{id}/delete",
      // Round 7: ending a possible invoice clone's hold, and asking the payee's bank again; A's signed-in owner is tried
      // below with a correctly bound passkey confirmation of A's own, against B's invoice and payee.
      "POST /v1/engine/invoices/{id}/rejection",
      // 22 Dec 2026: the two ways out of a held invoice (test/hold-ways-out.test.ts tries another company's too).
      "POST /v1/engine/invoices/{id}/do-not-pay", "POST /v1/engine/invoices/{id}/paid-elsewhere", "POST /v1/engine/invoices/{id}/paid-elsewhere/reopen", "POST /v1/engine/invoices/{id}/draft-deleted", "POST /v1/engine/invoices/{id}/accept-credit", "POST /v1/engine/invoices/{id}/hold-cleared",
      // 22 Dec 2026: a bill its supplier collects, released by an owner (test/cloud-debit-release.test.ts tries another company too).
      // 24 Dec 2026: a supplier's correction set aside; the row is found through the caller's own company only.
      "POST /v1/engine/invoices/{id}/correction-set-aside",
      "POST /v1/engine/invoices/{id}/release-debit",
      "POST /v1/engine/invoices/{id}/release-copy", "POST /v1/engine/payees/{id}/ask-bank",
      // 22 Dec 2026 (governance): a supplier's contact person, by its id in the caller's own engine (another company's
      // K-… is not in it: test/governance-contact-person.test.ts).
      "GET /v1/engine/supplier-contacts/{id}/export", "POST /v1/engine/supplier-contacts/{id}/erase",
      // 10 Dec (X-PLAN-062): a call-back task's statement and outcome; the task is the caller's own engine's (another
      // company's CB-… id answers 404: test/cloud-callback-routes.test.ts).
      // 22 Dec: a phone number an owner found; the account is looked up in the caller's own engine (test/cloud-callback-routes.test.ts).
      "POST /v1/engine/callbacks/accounts/{id}/phone",
      "GET /v1/engine/callbacks/{id}/statement", "POST /v1/engine/callbacks/{id}/outcome",
      // 24 Dec 2026: a note of a call about a held bill, by its id in the caller's own engine (another company's: test/cloud-bill-call.test.ts).
      "GET /v1/engine/bill-calls/{id}", "GET /v1/engine/bill-calls/{id}/withdrawal", "POST /v1/engine/bill-calls/{id}/withdraw",
      "GET /v1/engine/bill-calls/{id}/statement", "POST /v1/engine/bill-calls/{id}/note",
      "POST /v1/engine/invoices/{id}/pay", "GET /v1/engine/proposals/{id}",
      // v1.7.0: the bank file a payment was executed as (the approver's only) and a payment's authorisation dossier.
      // 22 Dec 2026: the flagged bank statement lines an owner checked with the bank (test/cloud-own-bank.test.ts tries another company's).
      "GET /v1/engine/proposals/{id}/bank-file", "POST /v1/engine/proposals/{id}/own-bank-check", "POST /v1/engine/proposals/{id}/file-thrown-away", "GET /v1/engine/proposals/{id}/dossier",
      // 12 Dec (P07-020): confirming or cancelling a lost laptop's TPM re-enrolment; the engine is the caller's own
      // company's, so another company's re-enrolment is not in it (test/cloud-tenancy-matrix.test.ts).
      "POST /v1/engine/notary/devices/reenrolments/{id}/proof", "POST /v1/engine/notary/devices/reenrolments/{id}/confirm", "POST /v1/engine/notary/devices/reenrolments/{id}/cancel",
      // 4 Dec (verify-fixes): confirming or cancelling the recovery of a lost post-quantum key, an owner's or the CFO's after a fresh
      // passkey assertion. The engine is the caller's own company's, so another company's recovery is not in it.
      "POST /v1/engine/passkey/pq/recovery/{id}/confirm", "POST /v1/engine/passkey/pq/recovery/{id}/cancel",
      "POST /v1/engine/proposals/{id}/approve",
      // 30 Nov (layer 4): cancelling an approved payment in the CFO's cancel window.
      "POST /v1/engine/proposals/{id}/cancel", "POST /v1/engine/proposals/{id}/lines/{line}/remove",
      // 30 Nov (security review item 2): releasing a payment held because its confirmation reached no one.
      "POST /v1/engine/proposals/{id}/release", "POST /v1/engine/proposals/{id}/retry",
      // 14 Nov: a new supplier from an invoice (Purser Cloud's Airwallex actions).
      "POST /v1/engine/invoices/{id}/supplier",
      "POST /v1/engine/invoices/{id}/practice-supplier",
      // The hands-on demo's (cloud/src/try/engineRoutes.ts): the signed terms, and the one pay route (a test company's only).
      // 14 Nov: the sandbox override of a possible duplicate, and Reject (a test company's only).
      "POST /v1/engine/invoices/{id}/clear", "POST /v1/engine/invoices/{id}/reject",
      "GET /v1/engine/proposals/{id}/terms", "POST /v1/engine/proposals/{id}/pay",
      // 14 Nov (step 2): Sandbox: move to PAID, a test company's only, like pay.
      "POST /v1/engine/proposals/{id}/payout/simulate",
      // 22 Dec 2026: how a bill is booked, and the change of it.
      "GET /v1/engine/invoices/{id}/booking", "POST /v1/engine/invoices/{id}/booking"]);
    for (const r of withId) {
      const engine = r.path.startsWith("/v1/engine/");
      const recovery = r.path.startsWith("/v1/engine/passkey/pq/recovery/");
      // 12 Dec: a lost laptop's re-enrolment (P07-020) takes a fresh passkey assertion too.
      const reenrol = r.path.startsWith("/v1/engine/notary/devices/reenrolments/");
      const recon = r.path.startsWith("/v1/engine/reconciliation/");
      // 22 Dec: a phone number an owner found for an account of a call-back takes one as well.
      const phone = r.path === "/v1/engine/callbacks/accounts/{id}/phone";
      const id = phone ? "C-0001" : r.path.includes("/keys/") ? bIds.key : r.path.includes("/users/") ? bIds.user : r.path.includes("/mail/") ? bIds.mail
        : r.path.startsWith("/v1/engine/proposals/") ? bIds.proposal : r.path.startsWith("/v1/engine/payees/") ? bIds.payee : recovery ? "R-00000000000000b0" : reenrol ? "NR-00000000000000b0" : recon ? "rx_00000000000000b0" : engine ? bIds.engineInvoice : bIds.invoice;
      // 24 Dec: a note of a call names a number and an outcome: ones that fit, so the lookup itself refuses.
      const billCall = r.path.startsWith("/v1/engine/bill-calls/");
      const path = r.path.replace(/\{\w+\}/, id!) + (billCall && r.method === "GET" ? "?contact=K-0001&outcome=THEIRS&note=BC-0001" : "");
      const res = await c.req(r.method, path, { key: A.key, ...(r.method === "POST" ? { body: r.path.endsWith("/done") ? { status: "done" } : {} } : {}) });
      expect([403, 404, 409], `${r.method} ${path}: ${res.status} ${JSON.stringify(res.json)}`).toContain(res.status);
      expect(JSON.stringify(res.json)).not.toContain("Zeeland");
      if (!engine) continue;
      const hold = HOLD_ROUTES[`${r.method} ${r.path}`];
      if (hold) {
        // A's owner, with a fresh passkey confirmation correctly bound to this action, A's company and B's object: A's
        // own engine does not hold B's invoice or payee, so it is refused (409) like a missing one, and nothing of B is said.
        const h = hold(id!);
        const ch = await c.req("POST", "/v1/engine/hold-actions/challenge", { key: A.session, body: { action: h.action, target: id!, text: h.text, ...(h.other ? { other: h.other } : {}) } });
        expect(ch.status, JSON.stringify(ch.json)).toBe(200);
        const proof = { challenge_id: ch.json.challenge_id, credential_id: A.ownerPasskey.credential_id, assertion: cloudAssertion(A.ownerPasskey, holdChallengeOf(ch.json.statement_sha256 as string, ch.json.nonce as string)) };
        const bound = await c.req(r.method, path, { key: A.session, body: { ...h.body, ...proof } });
        expect(bound.status, `${r.method} ${path} with A's bound confirmation: ${JSON.stringify(bound.json)}`).toBe(409);
        for (const m of ["Bergtex", "Zeeland", B.id]) expect(JSON.stringify(bound.json), m).not.toContain(m);
        continue;
      }
      // A's signed-in owner passes the gate a key does not (the passkey routes are for a session): B's invoice and
      // proposal are not there for A either, exactly like ones that do not exist.
      // A recovery route takes a fresh passkey assertion first: A's owner gives one, so the lookup itself is what refuses.
      // A contact person's erasure takes one too (22 Dec 2026); B's contact is not in A's engine: 404.
      const contactErase = r.path === "/v1/engine/supplier-contacts/{id}/erase";
      // Letting a held payment go takes one as well (22 Dec 2026): without it the gate refuses before any lookup.
      const release = r.path === "/v1/engine/proposals/{id}/release";
      // Putting right what was misread takes the field a person typed (22 Dec 2026): a body that fits, so the lookup itself refuses.
      // Reading it again takes an empty body.
      const correction = r.path === "/v1/engine/invoices/{id}/correction", again = r.path === "/v1/engine/invoices/{id}/read-again", stopped = r.path.startsWith("/v1/engine/stopped-files/");
      const up = recovery || reenrol || contactErase || release || phone || stopped ? await stepUpHeaders(c, A.session, A.ownerPasskey) : {};
      const signedIn = await c.req(r.method, path, { key: A.session, headers: up, ...(r.method === "POST" ? { body: recovery ? { assertion: {} } : recon ? (r.path.endsWith("/sign-off") ? { note: "a fee of one cent" } : {}) : correction ? { invoice_no: "ANOTHER-1" } : r.path.endsWith("/booking") ? { reason: "the wrong account", lines: [{ line_no: 1, account: "6200", cost_centre: "OPS", vat_code: "P21" }] } : again ? {} : stopped ? (r.path.endsWith("/let-in") ? { note: "the supplier was called" } : {}) : phone ? { value: "+31 20 555 0133", where: "the company register" } : r.path.endsWith("/withdraw") ? { note_id: "BC-0001", recorded_at: "2026-11-08T12:00:00.000Z", credential: {} } : billCall ? { contact_id: "K-0001", outcome: "THEIRS", recorded_at: "2026-11-08T12:00:00.000Z", credential: {} } : { terms_sha256: "0".repeat(64), credential: {} } } : {}) });
      // The pay route is a test company's only: A (a product company) is turned away before any proposal is looked up.
      // A recovery that is not in A's engine is refused by the engine as unknown (409), as one that does not exist.
      if (reenrol) expect([404, 409], `${r.method} ${path} with A's session: ${JSON.stringify(signedIn.json)}`).toContain(signedIn.status);
      else if (recovery || correction || again || recon) expect(signedIn.status, `${r.method} ${path} with A's session: ${JSON.stringify(signedIn.json)}`).toBe(409);
      else expect(signedIn.status, `${r.method} ${path} with A's session: ${JSON.stringify(signedIn.json)}`).toBe((r.path.endsWith("/pay") || r.path.endsWith("/payout/simulate")) && r.path.includes("/proposals/") ? 403 : 404);
      expect(JSON.stringify(signedIn.json)).not.toContain("Bergtex");
    }
    // A report or the insight never mixes in the other company's ledger or invoices.
    const trial = JSON.stringify((await c.req("GET", "/v1/reports/trial", { key: A.key })).json);
    expect(trial).not.toContain(B.id);
  });

  it("leave the other company's data exactly as it was", async () => {
    expect(await snapshot(B.id)).toBe(bSnapshot);
    // B's engine too: the same invoice, the same pending proposal, and not one event more.
    expect(await engineSnapshot()).toBe(bEngine);
    expect((await c.req("GET", `/v1/engine/proposals/${bIds.proposal!}`, { key: B.key })).json.proposal).toMatchObject({ id: bIds.proposal, status: "PENDING_APPROVAL" });
    // And B's own key still reads B.
    const r = await c.req("GET", `/v1/invoices/${bIds.invoice!}`, { key: B.key });
    expect(r.status).toBe(200);
  });

  it("cannot push into the other company: a push lands in the caller's own company only", async () => {
    const before = await snapshot(B.id);
    const r = await c.req("POST", "/v1/sync", { key: A.key, body: { vendors: [{ id: "intruder", name: "Intruder", status: "active", updated_at: NOW.toISOString(), body: { tenant: B.id } }] } });
    expect(r.status).toBe(200);
    expect(await snapshot(B.id)).toBe(before);
    expect(await c.env.sql.first("SELECT tenant_id FROM vendors WHERE id = 'intruder'")).toEqual({ tenant_id: A.id });
  });
});
