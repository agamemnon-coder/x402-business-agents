// The engine's actions as routes of the cloud's API (cloud/src/engine/routes.ts), behind the cloud's own gates. Here
// the engine is the Node one (cloud/src/engine/node.ts: an EngineHost per company on better-sqlite3 in memory, the
// stand-in bank on test money, the parser as reader); the Durable Object answers the same routes through the same
// interface (cloud/src/engine/api.ts). The CFO's phone is a software passkey. Nothing reaches the network.
import { createHash } from "node:crypto";
import { build } from "esbuild";
import { BOUND_ACTION_ROUTES, SESSION_WRITE_ROUTES } from "../cloud/src/stepUp.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ROUTES } from "../cloud/src/app.js";
import { SlowDown } from "../cloud/src/engine/api.js";
import { TRY_ENGINE_ROUTES } from "../cloud/src/try/engineRoutes.js";
import { blobVault, vaultKey } from "../cloud/src/engine/vaultR2.js";
import { sha256Hex } from "../src/lib/terms.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN_HOME as EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { listedSession, ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

// The sample invoice is due 16 Nov 2026 and the engine reads the real date for "overdue": from 17 Nov every run here
// failed (a date bomb). The real date is held at the day this file was written for; the rest of the clock still runs.
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-11-10T09:00:00Z")); });
afterAll(() => { vi.useRealTimers(); });


const IBAN = "DE89370400440532013000";
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
/** A renumbered copy of the same invoice: the engine holds it for a person (possible duplicate). */
const EN_COPY = EN.replace(/BTX-2026-21/g, "BTX-2026-21A");
// The engine's own block; the hands-on demo's engine routes are a block of their own (test/engine-try-world.test.ts).
const ENGINE_ROUTES = ROUTES.filter((r) => (r.path === "/v1/engine" || r.path.startsWith("/v1/engine/")) && !(TRY_ENGINE_ROUTES as readonly string[]).includes(`${r.method} ${r.path}`));
const at = (path: string) => path.replace("{id}", "AP-0001").replace("{credential}", "AAAAAAAAAAAAAAAAAAAAAA").replace("{device}", "purser-n2-thinkpad").replace("{line}", "P-0002");

interface Proposal { id: string; kind: string; status: string; terms_sha256: string; challenge: string; facts: [string, string][]; warnings: string[] }
interface Invoice { id: string; status: string; payable: boolean; vendor: string; total: string; findings: { code: string }[]; doc_sha256: string; proposal: Proposal | null }
interface Settled { invoice_status: string | null; transfer_status: string | null; ledger_entries: number; vault_added: string[]; fed: boolean; error: string | null }

let c: TestCloud;
let A: TestTenant;
let B: TestTenant;
let viewer: string;
let reader: string;
let bytes: Buffer;
const phone = new FakeAuthenticator();

beforeAll(async () => {
  c = testCloud({ engine: true });
  A = await c.tenant("northwind");
  B = await c.tenant("bravo");
  // The engine speaks the company's language; this company's is English.
  expect((await c.req("POST", "/v1/company", { key: A.session, body: { language: "en" } })).status).toBe(200);
  const v = await c.req("POST", "/v1/users", { key: A.session, body: { display_name: "Vera Viewer", role: "viewer" } });
  viewer = await listedSession(c, { tenantId: A.id, userId: v.json.id as string, role: "viewer" });
  reader = (await c.req("POST", "/v1/keys", { key: A.session, body: { name: "read only", scopes: ["read"] } })).json.api_key as string;
  bytes = await pdfOf(EN);
});
afterAll(() => c.close());

describe("the route table", () => {
  it("holds the engine's routes, each with what it needs", () => {
    expect(ENGINE_ROUTES.map((r) => `${r.method} ${r.path} ${r.need}`)).toEqual([
      "GET /v1/engine read",
      // 30 Nov: the AP clerk (docs/security/roles.md) uploads too; admin covers ap. The exceptions queue and the clerk's work.
      "POST /v1/engine/documents ap",
      // 12 Dec (X-PLAN-103): the company's own money SLIs, read only.
      "GET /v1/engine/slo read",
      "GET /v1/engine/exceptions read",
      // 26 Dec 2026 (P25-027): the differences with the bank, who takes one and who closes it; the route admits an owner, the CFO or the clerk.
      "GET /v1/engine/reconciliation read",
      "POST /v1/engine/reconciliation/{id}/take read",
      "POST /v1/engine/reconciliation/{id}/sign-off read",
      "POST /v1/engine/invoices/{id}/notes ap",
      "POST /v1/engine/invoices/{id}/callback-request ap",
      "POST /v1/engine/invoices/{id}/callback-confirmed ap",
      // 25 Dec 2026 (P13-011): purchase orders and what arrived; a session's, the ap scope.
      "GET /v1/engine/purchase-orders read",
      "POST /v1/engine/purchase-orders ap",
      "POST /v1/engine/purchase-orders/receipt ap",
      "POST /v1/engine/purchase-orders/close ap",
      "POST /v1/engine/purchase-orders/link ap",
      "POST /v1/engine/purchase-orders/unlink ap",
      "POST /v1/engine/purchase-orders/import ap",
      // 22 Dec 2026: a person corrects what was read, or has it read again.
      "POST /v1/engine/invoices/{id}/correction ap",
      "POST /v1/engine/invoices/{id}/read-again ap",
      // 25 Dec 2026: the files the malware scan refused; only an owner lets one in (test/stopped-files.test.ts).
      "GET /v1/engine/stopped-files ap",
      "POST /v1/engine/stopped-files/{id}/let-in admin",
      "POST /v1/engine/stopped-files/{id}/delete ap",
      // 22 Dec: the company's own account its bank files are paid from: read by its last four digits, set by an owner.
      "GET /v1/engine/own-account read",
      "POST /v1/engine/own-account admin",
      // 10 Dec (X-PLAN-062): the call-back of a new or changed payee account. A contact is an owner's (admin, a session
      // with a fresh assertion); the rest let a reader in, then admit only a signed-in owner, CFO or AP clerk, and the
      // outcome only with that person's own approval passkey (test/cloud-callback-routes.test.ts).
      "POST /v1/engine/supplier-contacts admin",
      // Round 7: a person ends a possible invoice clone's hold, or asks the payee's bank again: an owner's (admin, a
      // session, the passkey over that one action's one-time confirmation; test/cloud-clone-routes.test.ts).
      "POST /v1/engine/hold-actions/challenge admin",
      "POST /v1/engine/invoices/{id}/rejection admin",
      // 22 Dec 2026: the two ways out of a held invoice (test/hold-ways-out.test.ts).
      "POST /v1/engine/invoices/{id}/do-not-pay ap",
      // 24 Dec 2026: "I paid this at my own bank", and opening that bill again (test/cloud-paid-elsewhere.test.ts).
      "POST /v1/engine/invoices/{id}/paid-elsewhere ap",
      "POST /v1/engine/invoices/{id}/paid-elsewhere/reopen ap",
      // 30 Dec 2026: a credit note a person checked with its supplier (test/credit-notes-booked.test.ts).
      "POST /v1/engine/invoices/{id}/accept-credit ap",
      "POST /v1/engine/invoices/{id}/hold-cleared admin",
      // 22 Dec 2026: a bill its supplier collects, paid by the company after all (test/cloud-debit-release.test.ts).
      // 24 Dec 2026: a supplier's own correction with no invoice left to reject (test/a2a-correction-page.test.ts).
      "POST /v1/engine/invoices/{id}/correction-set-aside admin",
      "POST /v1/engine/invoices/{id}/release-debit admin",
      "POST /v1/engine/invoices/{id}/release-copy admin",
      "GET /v1/engine/payees read",
      "POST /v1/engine/payees/{id}/ask-bank admin",
      // 22 Dec 2026 (governance): a contact person's own data (read, then a signed-in owner, CFO or AP clerk) and their
      // erasure (an owner's, a session with a fresh assertion; refused while a signed call-back names them).
      "GET /v1/engine/supplier-contacts/{id}/export read",
      // 24 Dec 2026 (governance): which invoices name a person; the route itself admits only a signed-in owner.
      "POST /v1/engine/person-search read",
      "POST /v1/engine/supplier-contacts/{id}/erase admin",
      "GET /v1/engine/callbacks read",
      "POST /v1/engine/callbacks/open read",
      // 22 Dec: a phone number an owner found themselves, for a supplier with none from before the change.
      "POST /v1/engine/callbacks/accounts/{id}/phone admin",
      "GET /v1/engine/callbacks/{id}/statement read",
      "POST /v1/engine/callbacks/{id}/outcome read",
      // 24 Dec 2026: a note of a call about a held bill (test/cloud-bill-call.test.ts): it pays nothing and ends no hold.
      "GET /v1/engine/bill-calls read",
      "GET /v1/engine/bill-calls/{id} read",
      "GET /v1/engine/bill-calls/{id}/withdrawal read",
      "POST /v1/engine/bill-calls/{id}/withdraw read",
      "GET /v1/engine/bill-calls/{id}/statement read",
      "POST /v1/engine/bill-calls/{id}/note read",
      "GET /v1/engine/invoices read",
      "POST /v1/engine/invoices/{id}/pay propose",
      "GET /v1/engine/proposals/{id} read",
      // v1.7.0: the bank file an approved bank file payment was executed as (src/payouts/bankFile.ts), read only.
      "GET /v1/engine/proposals/{id}/bank-file approve",
      "POST /v1/engine/proposals/{id}/own-bank-check admin",
      "POST /v1/engine/proposals/{id}/file-thrown-away admin",
      // v1.7.0: a payment's authorisation dossier, read only (src/dossier/dossier.ts).
      "GET /v1/engine/proposals/{id}/dossier read",
      "POST /v1/engine/passkey/start approve",
      "POST /v1/engine/passkey/finish approve",
      // 4 Dec: the post-quantum leg beside the passkey (src/passkey/pqLeg.ts).
      "POST /v1/engine/passkey/pq/start approve",
      "POST /v1/engine/passkey/pq/finish approve",
      "GET /v1/engine/passkey/pq/wraps read",
      "POST /v1/engine/passkey/pq/{credential}/revoke approve",
      "POST /v1/engine/notary/devices admin",
      // 12 Dec (P07-020): a lost laptop's TPM re-enrolled by two people; the confirm route itself admits only an owner or
      // the CFO, signed in with a fresh passkey, never the one who asked.
      "POST /v1/engine/notary/devices/reenrolments admin",
      "GET /v1/engine/notary/devices/reenrolments read",
      "POST /v1/engine/notary/devices/reenrolments/{id}/proof admin",
      "POST /v1/engine/notary/devices/reenrolments/{id}/confirm read",
      "POST /v1/engine/notary/devices/reenrolments/{id}/cancel admin",
      "GET /v1/engine/notary/devices admin",
      // 25 Dec 2026: what the engine judged last, for another program (P05-009), and a measurement taken back (P05-033).
      "GET /v1/engine/notary/devices/{device}/evidence admin",
      "POST /v1/engine/notary/measurements/withdrawn admin",
      "POST /v1/engine/notary/devices/{device}/nonce read",
      "POST /v1/engine/notary/devices/{device}/attest read",
      "POST /v1/engine/passkey/pq/recovery read",
      "POST /v1/engine/passkey/pq/recovery/{id}/confirm read",
      "POST /v1/engine/passkey/pq/recovery/{id}/cancel read",
      // 2 Dec (approver continuity): stopping an approval key; the route checks who (an owner, or an approver past their
      // own cooling-off, for another's key in its cooling-off; the key's own person for their own) and a fresh passkey.
      "POST /v1/engine/passkeys/{credential}/revoke read",
      "POST /v1/engine/policy/second-key admin",
      // 26 Nov: the CFO's emergency stop (src/policy/emergencyStop.ts), pulled and lifted with the passkey.
      "POST /v1/engine/emergency-stop approve",
      // 22 Dec: a person's stop (src/policy/personStop.ts); the route admits only an owner or an approver, signed in.
      "POST /v1/engine/payment-stop read",
      "POST /v1/engine/security-key/start approve",
      "POST /v1/engine/security-key/finish approve",
      "POST /v1/engine/proposals/{id}/approve approve",
      // 30 Nov (layer 4): the CFO's cancel window; cancelling takes the approve scope and a session, like approving.
      "POST /v1/engine/proposals/{id}/cancel approve",
      "POST /v1/engine/proposals/{id}/lines/{line}/remove approve",
      // 30 Nov (security review item 2): a payment held because its confirmation reached no one, released by the approver.
      "POST /v1/engine/proposals/{id}/release approve",
      // 10 Dec (X-PLAN-098): the Security settings area (src/policy/securitySettings.ts).
      "GET /v1/engine/policy/security read", "POST /v1/engine/policy/security admin", "POST /v1/engine/policy/cooldown admin",
      "POST /v1/engine/proposals/{id}/retry admin",
      // 14 Nov: Purser Cloud's Airwallex actions (src/engine/awxActions.ts).
      "GET /v1/engine/airwallex read",
      "POST /v1/engine/invoices/{id}/supplier admin",
      // 29 Dec 2026: a sandbox company's own test supplier, by a person's press.
      "POST /v1/engine/invoices/{id}/practice-supplier admin",
      "POST /v1/engine/batch admin",
      "POST /v1/engine/deposit admin",
      "POST /v1/engine/sync admin",
      "GET /v1/engine/events read",
      "GET /v1/engine/vault read",
      // 4 Dec (key transparency): the company's approver-key log, read only.
      "GET /v1/engine/keylog read",
      // 25 Dec 2026 (the approval log): every decision on a payment, read only.
      "GET /v1/engine/approval-log read",
      "GET /v1/engine/vault/file read",
      // v1.7.0: shadow mode, past paid invoices replayed through the checks; code only, nothing written (src/shadow/).
      "POST /v1/engine/shadow read",
      // camt.053 reconciliation (src/payouts/statementRecon.ts): the route lets a reader in, then admits only an owner
      // (admin) or the approver (approve) before the body is read; it records and flags, and moves nothing.
      "POST /v1/engine/bank-statements read",
      // 22 Dec 2026: how a bill is booked, and the change of it by a person who may keep the books (docs/book-codes.md).
      "GET /v1/engine/invoices/{id}/booking read",
      "POST /v1/engine/invoices/{id}/booking books",
    ]);
    // One block: nothing else stands between them.
    const first = ROUTES.indexOf(ENGINE_ROUTES[0]!);
    // The booking of a bill is the books' own block (cloud/src/bookRoutes.ts).
    const block = ENGINE_ROUTES.filter((r) => !r.path.endsWith("/booking"));
    expect(ENGINE_ROUTES.length - block.length).toBe(2);
    expect(ROUTES.slice(first, first + block.length)).toEqual(block);
  });
});

describe("one supplier invoice, from upload to paid, booked and archived, over HTTP with an owner's session", () => {
  let proposal: Proposal;

  it("says where the engine stands: test money, no passkey yet, both chains whole", async () => {
    const r = await c.req("GET", "/v1/engine", { key: A.session });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ mode: "test_money", passkey: null, chains: { audit: true, ledger: true } });
    expect(Number((r.json.balances as Record<string, string>).EUR)).toBeGreaterThan(0);
  });

  it("takes the upload: read by the parser, checked, ready to pay", async () => {
    const r = await c.req("POST", "/v1/engine/documents", { key: A.session, body: { filename: "bergtex-BTX-2026-21.pdf", mime: "application/pdf", base64: b64(bytes) } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ kind: "invoice", sha256: sha256(bytes) });
    expect(r.json.invoice).toMatchObject({ id: "AP-0001", status: "ready", status_words: "Ready to pay", payable: true, vendor: "Bergtex Textil GmbH", invoice_no: "BTX-2026-21", currency: "EUR", total: "1850.00", read_by: "parser", findings: [], doc_sha256: sha256(bytes), proposal: null });
    const list = await c.req("GET", "/v1/engine/invoices", { key: A.session });
    expect(list.status).toBe(200);
    expect((list.json.items as Invoice[]).map((i) => `${i.id} ${i.status}`)).toEqual(["AP-0001 ready"]);
  });

  it("files the payment for approval: the exact terms' hash, what the passkey signs, and the facts a person reads", async () => {
    const r = await c.req("POST", "/v1/engine/invoices/AP-0001/pay", { key: A.session });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    proposal = r.json.proposal as Proposal;
    expect(proposal).toMatchObject({ id: "P-0001", kind: "invoice_payment", status: "PENDING_APPROVAL", terms_sha256: expect.stringMatching(/^[0-9a-f]{64}$/), warnings: [] });
    expect(proposal.challenge).toBe(challengeFor(proposal.terms_sha256));
    expect(proposal.facts).toEqual(expect.arrayContaining([["Amount", "EUR 1,850.00"], ["Payee", "Bergtex Textil GmbH, IBAN …3000"]]));

    const one = await c.req("GET", "/v1/engine/proposals/P-0001", { key: A.session });
    expect(one.status).toBe(200);
    expect(one.json).toEqual({ proposal });
    expect((await c.req("GET", "/v1/engine/proposals/P-0999", { key: A.session })).status).toBe(404);

    // Filed once: a second time the engine says why not.
    const twice = await c.req("POST", "/v1/engine/invoices/AP-0001/pay", { key: A.session });
    expect(twice.status).toBe(409);
    expect(twice.json.error).toMatch(/^AP-0001 is waiting cfo, not ready to pay/);
    expect((await c.req("POST", "/v1/engine/invoices/AP-0404/pay", { key: A.session })).status).toBe(404);
  });

  it("sets up the approval passkey of the signed-in person, on the cloud's own relying party", async () => {
    const start = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
    expect(start.status, JSON.stringify(start.json)).toBe(200);
    expect(start.json).toEqual({
      challenge: expect.stringMatching(/^[A-Za-z0-9_-]{20,}$/), code: expect.any(String), rp: { id: RP, name: "Purser" },
      user: { id: expect.stringMatching(/^[\w-]{22}$/), name: "Owner", displayName: "Owner" }, exclude: [],
    });
    // A passkey made for another challenge is refused, in the engine's words.
    const other = await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: start.json.code, credential: new FakeAuthenticator().register({ challenge: "bm90LXRoZS1jaGFsbGVuZ2U", origin: ORIGIN, rpId: RP }) } });
    expect(other.status).toBe(409);
    expect(other.json.code).toBe("conflict");

    const again = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
    const done = await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: again.json.code, credential: phone.register({ challenge: again.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    // The company's first approval key: nothing more is asked, and it does not cool off (review finding 2).
    expect(done.json).toEqual({ credential_id: phone.credentialId, how: "first", cooling_until: null });
    // The label is the signed-in person's name, never something the request says.
    expect((await c.req("GET", "/v1/engine", { key: A.session })).json.passkey).toEqual({ credential_id: phone.credentialId, label: "Owner" });
    expect((await c.req("POST", "/v1/engine/passkey/start", { key: A.session })).json.exclude).toEqual([phone.credentialId]);
  });

  it("refuses a signature over other terms: nothing is paid", async () => {
    const r = await c.req("POST", "/v1/engine/proposals/P-0001/approve", { key: A.session, body: { terms_sha256: proposal.terms_sha256, credential: phone.sign({ challenge: challengeFor(sha256Hex("other terms")), origin: ORIGIN, rpId: RP, counter: 1 }) } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    // In plain words, never the WebAuthn library's own sentence (and not as an error: the request itself was fine).
    expect(r.json).toEqual({ status: "refused", message: "This signature is over other terms than the ones on screen. Nothing was paid.", settled: null });
    expect(((await c.req("GET", "/v1/engine/invoices", { key: A.session })).json.items as Invoice[])[0]).toMatchObject({ id: "AP-0001", status: "waiting_cfo" });
    expect((await c.req("GET", "/v1/payments", { key: A.session })).json.items).toEqual([]);
  });

  it("refuses the right signature sent with other terms than the proposal's: nothing is paid", async () => {
    const r = await c.req("POST", "/v1/engine/proposals/P-0001/approve", { key: A.session, body: { terms_sha256: sha256Hex("other terms"), credential: phone.sign({ challenge: proposal.challenge, origin: ORIGIN, rpId: RP, counter: 2 }) } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toEqual({ status: "refused", message: "The terms sent with this approval are not the ones on screen. Nothing was paid.", settled: null });
    expect(((await c.req("GET", "/v1/engine/invoices", { key: A.session })).json.items as Invoice[])[0]).toMatchObject({ id: "AP-0001", status: "waiting_cfo" });
    expect((await c.req("GET", "/v1/payments", { key: A.session })).json.items).toEqual([]);
  });

  it("pays on the right signature: paid on the stand-in bank, booked, archived, and the read model fed", async () => {
    const r = await c.req("POST", "/v1/engine/proposals/P-0001/approve", { key: A.session, body: { terms_sha256: proposal.terms_sha256, credential: phone.sign({ challenge: proposal.challenge, origin: ORIGIN, rpId: RP, counter: 2 }) } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ status: "approved", message: expect.stringContaining("P-0001 approved") });
    const settled = r.json.settled as Settled;
    expect(settled).toMatchObject({ invoice_status: "paid", transfer_status: "PAID", ledger_entries: 7, fed: true, error: null });
    expect(settled.vault_added).toHaveLength(3);

    // The read model, through the routes every console screen already uses.
    const invoices = (await c.req("GET", "/v1/invoices", { key: A.session })).json.items as { id: string; status: string }[];
    expect(invoices.find((i) => i.id === "AP-0001")).toMatchObject({ status: "paid", vendor: "Bergtex Textil GmbH", total: "1850.00" });
    const doc = await c.req("GET", "/v1/invoices/AP-0001/document", { key: A.session });
    expect(Buffer.from(await doc.res.arrayBuffer()).equals(bytes)).toBe(true);
    expect((await c.req("GET", "/v1/ledger/entries", { key: A.session })).json.items).toHaveLength(7);
    expect(((await c.req("GET", "/v1/payments", { key: A.session })).json.items as { status: string }[]).map((p) => p.status)).toEqual(["PAID"]);
    expect((await c.req("GET", "/v1/engine", { key: A.session })).json.chains).toEqual({ audit: true, ledger: true });
  });

  it("follows, books, archives and feeds again on request, and adds nothing", async () => {
    const r = await c.req("POST", "/v1/engine/sync", { key: A.key });
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ invoice_status: null, transfer_status: null, ledger_entries: 7, vault_added: [], fed: true, error: null });
  });

  it("pages the engine's events by seq, and none carries the invoice's IBAN", async () => {
    const first = await c.req("GET", "/v1/engine/events?after=0&limit=5", { key: reader });
    expect(first.status).toBe(200);
    const items = first.json.items as { seq: number; event: string; fields: Record<string, unknown> }[];
    expect(items.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(first.json.next).toBe(5);
    const all = await c.req("GET", "/v1/engine/events", { key: reader });
    const events = all.json.items as { seq: number; event: string }[];
    expect(events.length).toBeGreaterThan(5);
    expect(events.map((e) => e.event)).toEqual(expect.arrayContaining(["treasury.seeded", "ap.received", "proposal.created", "passkey.enrolled", "proposal.approved", "transfer.created"]));
    const rest = await c.req("GET", `/v1/engine/events?after=${all.json.next as number}`, { key: reader });
    expect(rest.json).toEqual({ items: [], next: all.json.next });
    expect(JSON.stringify(all.json)).not.toContain(IBAN);
    for (const bad of ["after=-1", "after=x", "limit=0", "limit=201", "limit=1.5"]) expect((await c.req("GET", `/v1/engine/events?${bad}`, { key: reader })).status, bad).toBe(400);
  });

  it("lists the archive and hands out a file the index lists, and only such a file", async () => {
    const r = await c.req("GET", "/v1/engine/vault", { key: reader });
    expect(r.status).toBe(200);
    const files = r.json.files as { path: string; kind: string; bytes: number; sha256: string; added_at: string }[];
    expect(files.map((f) => f.kind).sort()).toEqual(["invoice", "receipt", "suppliers"]);
    // The archive is under the company's own prefix in the cloud's document store.
    expect((await c.env.blobs.list(`t/${A.id}/vault/`)).length).toBe(4);
    expect(await c.env.blobs.list(`t/${B.id}/vault/`)).toEqual([]);

    for (const f of files) {
      const got = await c.req("GET", `/v1/engine/vault/file?path=${encodeURIComponent(f.path)}`, { key: reader });
      expect(got.status, f.path).toBe(200);
      const body = Buffer.from(await got.res.arrayBuffer());
      expect(sha256(body)).toBe(f.sha256);
      expect(body.subarray(0, 5).toString("latin1")).toBe("%PDF-");
      expect(got.res.headers.get("content-type")).toBe("application/pdf");
      expect(got.res.headers.get("content-disposition")).toMatch(/^attachment; filename="[\w.-]+\.pdf"$/);
      expect(got.res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(got.res.headers.get("cache-control")).toBe("no-store");
    }
    const original = files.find((f) => f.kind === "invoice")!;
    expect(original.sha256).toBe(sha256(bytes));
    // The year's index is in the store but not in the list; a path that climbs, or that is not there, is no file.
    const index = `${original.path.split("/").slice(0, 2).join("/")}/index.json`;
    for (const path of [index, `${original.path}x`, "../../etc/passwd", ""]) expect((await c.req("GET", `/v1/engine/vault/file?path=${encodeURIComponent(path)}`, { key: reader })).status, path).toBe(404);
    expect((await c.req("GET", "/v1/engine/vault/file", { key: reader })).status).toBe(404);
  });
});

describe("the engine's catches, through the routes", () => {
  it("catches the same file again and a renumbered copy, and does not file a payment for a held invoice", async () => {
    const again = await c.req("POST", "/v1/engine/documents", { key: A.session, body: { filename: "again.pdf", base64: b64(bytes) } });
    expect(again.status).toBe(200);
    expect(again.json).toMatchObject({ kind: "duplicate_document", sha256: sha256(bytes), invoice: { id: "AP-0001" } });

    const copy = await c.req("POST", "/v1/engine/documents", { key: A.session, body: { filename: "copy.pdf", base64: b64(await pdfOf(EN_COPY)) } });
    expect(copy.status).toBe(200);
    const held = copy.json.invoice as Invoice;
    expect(held).toMatchObject({ id: "AP-0002", status: "needs_review", payable: false });
    expect(held.findings.map((f) => f.code)).toContain("possible_duplicate");

    const pay = await c.req("POST", "/v1/engine/invoices/AP-0002/pay", { key: A.session });
    expect(pay.status).toBe(409);
    expect(pay.json).toMatchObject({ code: "conflict", error: expect.stringMatching(/^AP-0002 is needs review, not ready to pay/) });
    expect(((await c.req("GET", "/v1/engine/invoices", { key: A.session })).json.items as Invoice[]).find((i) => i.id === "AP-0002")!.proposal).toBeNull();
  });

  it("archives the held invoice's document on the next sync, and feeds the read model", async () => {
    const r = await c.req("POST", "/v1/engine/sync", { key: A.session });
    expect(r.json).toMatchObject({ ledger_entries: 7, fed: true, error: null });
    // The held invoice's own document, and the suppliers list as it reads now.
    expect(r.json.vault_added).toEqual([expect.stringMatching(/BTX-2026-21A EUR 1850\.00\.pdf$/), expect.stringMatching(/Leveranciers .*\.pdf$/)]);
    expect(((await c.req("GET", "/v1/invoices", { key: A.session })).json.items as { id: string; status: string }[]).map((i) => `${i.id} ${i.status}`).sort()).toEqual(["AP-0001 paid", "AP-0002 needs_review"]);
  });
});

describe("try again: a payment whose execution failed, run once more over HTTP", () => {
  it("answers 200 with where things stand and pays once; 409 when there is nothing to retry; 403 to a viewer and a read-only key; 404 to another company", async () => {
    const t = await c.tenant("charlie");
    expect((await c.req("POST", "/v1/company", { key: t.session, body: { language: "en" } })).status).toBe(200);
    const v = await c.req("POST", "/v1/users", { key: t.session, body: { display_name: "Vic Viewer", role: "viewer" } });
    const tViewer = await listedSession(c, { tenantId: t.id, userId: v.json.id as string, role: "viewer" });
    const tReader = (await c.req("POST", "/v1/keys", { key: t.session, body: { name: "read only", scopes: ["read"] } })).json.api_key as string;
    const own = new FakeAuthenticator();
    expect((await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: "bergtex.pdf", base64: b64(bytes) } })).status).toBe(200);
    const p = (await c.req("POST", "/v1/engine/invoices/AP-0001/pay", { key: t.session })).json.proposal as Proposal;
    const start = await c.req("POST", "/v1/engine/passkey/start", { key: t.session });
    expect((await c.req("POST", "/v1/engine/passkey/finish", { key: t.session, body: { code: start.json.code, credential: own.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
    const retry = (key: string) => c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key });

    // Not approved yet: nothing to retry, in the engine's words.
    const early = await retry(t.session);
    expect(early.status).toBe(409);
    expect(early.json).toMatchObject({ code: "conflict", error: "P-0001 is PENDING_APPROVAL: there is nothing to try again; nothing was paid" });

    // Approved while the stand-in bank is away at the transfer: the payment fails and waits.
    const real = Object.getOwnPropertyDescriptor(FakeAirwallex.prototype, "createTransfer")!;
    try {
      FakeAirwallex.prototype.createTransfer = async () => { throw new Error("the stand-in bank is away"); };
      const r = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: t.session, body: { terms_sha256: p.terms_sha256, credential: own.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: 1 }) } });
      expect(r.json).toMatchObject({ status: "approved", settled: { invoice_status: "waiting_cfo", transfer_status: "SUBMITTING", error: expect.stringContaining("the stand-in bank is away") } });
      expect((await c.req("GET", `/v1/engine/proposals/${p.id}`, { key: t.session })).json.proposal).toMatchObject({ status: "FAILED" });

      // Those who may only read, and another company, cannot make it run.
      for (const key of [tViewer, tReader]) expect((await retry(key)).status).toBe(403);
      const other = await c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: B.session });
      expect(other.status).toBe(404);
      expect(other.json.error).toBe("no proposal");
    } finally {
      Object.defineProperty(FakeAirwallex.prototype, "createTransfer", real);
    }
    expect((await c.req("GET", `/v1/engine/proposals/${p.id}`, { key: t.session })).json.proposal).toMatchObject({ status: "FAILED" });

    // The bank is back: the retry pays, once.
    const paid = await retry(t.session);
    expect(paid.status, JSON.stringify(paid.json)).toBe(200);
    expect(paid.json).toMatchObject({ status: "retried", message: "P-0001 was run again: EXECUTED", settled: { invoice_status: "paid", transfer_status: "PAID", ledger_entries: 7, fed: true, error: null } });
    expect(((await c.req("GET", "/v1/payments", { key: t.session })).json.items as { status: string }[]).map((x) => x.status)).toEqual(["PAID"]);
    expect(((await c.req("GET", "/v1/invoices", { key: t.session })).json.items as { id: string; status: string }[]).find((i) => i.id === "AP-0001")).toMatchObject({ status: "paid" });

    // Paid: nothing to retry, for the session and for an admin key alike; no proposal there is 404.
    for (const key of [t.session, t.key]) {
      const again = await retry(key);
      expect(again.status).toBe(409);
      expect(again.json.error).toBe("P-0001 is EXECUTED: there is nothing to try again; the bank has paid it. Do not pay it by hand");
    }
    expect((await c.req("POST", "/v1/engine/proposals/P-0404/retry", { key: t.session })).status).toBe(404);
    expect(((await c.req("GET", "/v1/payments", { key: t.session })).json.items as unknown[])).toHaveLength(1);
    expect((await c.req("GET", "/v1/engine", { key: t.session })).json.chains).toEqual({ audit: true, ledger: true });
  });
});

describe("the cloud's own gates", () => {
  // Shadow mode is a POST that reads (a CSV in, a report out; test/cloud-engine-dossier-shadow.test.ts runs it with a read key and a viewer).
  const posts = ENGINE_ROUTES.filter((r) => r.method === "POST" && r.path !== "/v1/engine/shadow");
  // The file route answers 404 without a path, and the bank file route 404 for a proposal never executed as a bank file
  // (test/cloud-bank-file.test.ts); every other read answers by itself. The call-back's reads (10 Dec, X-PLAN-062) show
  // the contact to call and the statement to sign: a signed-in owner, CFO or AP clerk only, never a viewer or a key
  // (test/cloud-callback-routes.test.ts holds those refusals).
  const CALLBACK_READS = ["/v1/engine/bill-calls", "/v1/engine/bill-calls/{id}", "/v1/engine/bill-calls/{id}/withdrawal", "/v1/engine/bill-calls/{id}/statement", "/v1/engine/callbacks", "/v1/engine/callbacks/{id}/statement", "/v1/engine/supplier-contacts/{id}/export",
    // 25 Dec 2026 (P07-020): the lost laptops that wait to be let back in, an owner's or the CFO's own session only (test/notary-attestation-feed.test.ts).
    "/v1/engine/notary/devices/reenrolments"];
  const reads = ENGINE_ROUTES.filter((r) => r.method === "GET" && r.need !== "admin" && r.need !== "ap" && r.path !== "/v1/engine/vault/file" && r.path !== "/v1/engine/proposals/{id}/bank-file" && !CALLBACK_READS.includes(r.path));

  it("lets a viewer and a read-only key read, and do nothing else", async () => {
    expect(posts).toHaveLength(75); // 1 Jan 2027: which order an invoice is for, and that taken back;  29 Dec 2026: a practice supplier;  26 Dec 2026: a difference with the bank taken, and closed;  24 Dec 2026: a bill paid another way, closed and opened again; 24 Dec 2026: a payment taken out of a batch before it is signed; 25 Dec 2026: the TPM's answer in a lost laptop's re-enrolment (P07-020), a measurement taken back (P05-033). 25 Dec 2026: a stopped file let in, or deleted. 25 Dec 2026: purchase orders (an order, what arrived, its close, a list); governance, 24 Dec 2026; 24 Dec 2026: a file for the own bank that was never uploaded; 22 Dec 2026: how a bill is booked, changed by a person. 24 Dec 2026: a supplier's correction set aside. 24 Dec 2026: a note of a call about a held bill; 22 Dec 2026: a bill its supplier collects, released by an owner, and a phone number an owner found (the call-back); 22 Dec: a person's correction and Read again; the two ways out of a held invoice; a person's stop of all payments. 22 Dec 2026 (governance): a supplier contact person's erasure. 22 Dec: a flagged bank statement line an owner checked. 21 Dec (round 7): an invoice's rejection, a copy's release, the payee's bank asked again, and their one-time passkey confirmation. 12 Dec (P07-020): a lost laptop's re-enrolment (request, confirm, cancel). 10 Dec (X-PLAN-098): the Security settings area. 10 Dec (X-PLAN-062): the call-back (a supplier contact, a task opened, an outcome recorded). 4 Dec: the attestation feed (a laptop pinned, a nonce, a quote). 4 Dec: a lost leg's recovery (request, confirm, cancel). 4 Dec: the post-quantum leg (start, finish, revoke). 30 Nov: cancel and the cancel window; release, the confirmation's hold; the clerk's work; 2 Dec: stopping a key; camt.053: importing a bank statement
    for (const key of [viewer, reader]) {
      for (const r of posts) {
        const res = await c.req("POST", at(r.path), { key, body: {} });
        expect(res.status, `${r.path}: ${JSON.stringify(res.json)}`).toBe(403);
      }
      for (const r of reads) expect((await c.req("GET", r.path.replace("{id}", r.path.endsWith("/booking") ? "AP-0001" : "P-0001"), { key })).status, r.path).toBe(200);
    }
    // X-591-053: the laptops' attestation is the owner's to see (admin): a viewer and a read key are refused.
    for (const key of [viewer, reader]) expect((await c.req("GET", "/v1/engine/notary/devices", { key })).status).toBe(403);
    // Nothing happened: the held invoice has no proposal, and the passkey is the owner's.
    expect(((await c.req("GET", "/v1/engine/invoices", { key: viewer })).json.items as Invoice[]).find((i) => i.id === "AP-0002")!.proposal).toBeNull();
    expect((await c.req("GET", "/v1/engine", { key: viewer })).json.passkey).toEqual({ credential_id: phone.credentialId, label: "Owner" });
  });

  it("asks for a sign-in, and turns away a caller who is not signed in", async () => {
    // Twenty failed sign-ins from one address are the minute's limit (14 Nov: the Airwallex routes made them twenty; 26 Nov:
    // the emergency stop made the routes twenty-one): past twenty, and after the last, the next minute, as a person
    // trying again would.
    for (const [i, r] of ENGINE_ROUTES.entries()) {
      if (i > 0 && i % 20 === 0) c.clock.now = new Date(c.clock.now.getTime() + 61_000);
      expect((await c.req(r.method, at(r.path), r.method === "POST" ? { body: {} } : {})).status, r.path).toBe(401);
    }
    c.clock.now = new Date(c.clock.now.getTime() + 61_000);
  });

  it("does not let a key run a passkey ceremony for a person: an admin key gets 403 on the three passkey routes", async () => {
    const passkeyRoutes = ["/v1/engine/passkey/start", "/v1/engine/passkey/finish", "/v1/engine/proposals/P-0001/approve"];
    for (const path of passkeyRoutes) {
      const res = await c.req("POST", path, { key: A.key, body: { code: "x", terms_sha256: "0".repeat(64), credential: {} } });
      expect(res.status, path).toBe(403);
      expect(res.json.error).toMatch(/signed-in/);
    }
    // The same key does the rest (an upload, a payment filed, a sync).
    expect((await c.req("POST", "/v1/engine/sync", { key: A.key })).status).toBe(200);
    expect((await c.req("POST", "/v1/engine/documents", { key: A.key, body: { filename: "again.pdf", base64: b64(bytes) } })).json.kind).toBe("duplicate_document");
  });

  it("keeps companies apart: another company's session finds no invoice, no proposal and no archive file here", async () => {
    const path = ((await c.req("GET", "/v1/engine/vault", { key: A.session })).json.files as { path: string }[])[0]!.path;
    expect((await c.req("POST", "/v1/engine/invoices/AP-0001/pay", { key: B.session })).status).toBe(404);
    expect((await c.req("GET", "/v1/engine/proposals/P-0001", { key: B.session })).status).toBe(404);
    expect((await c.req("POST", "/v1/engine/proposals/P-0001/approve", { key: B.session, body: { terms_sha256: "0".repeat(64), credential: {} } })).status).toBe(404);
    expect((await c.req("GET", `/v1/engine/vault/file?path=${encodeURIComponent(path)}`, { key: B.session })).status).toBe(404);
    // Its own engine is empty, with its own test money.
    expect((await c.req("GET", "/v1/engine/invoices", { key: B.session })).json).toEqual({ items: [] });
    expect((await c.req("GET", "/v1/engine/vault", { key: B.session })).json).toEqual({ files: [] });
    expect((await c.req("GET", "/v1/engine/events", { key: B.session })).json.items).not.toEqual(expect.arrayContaining([expect.objectContaining({ subject: "AP-0001" })]));
    expect((await c.req("GET", "/v1/engine", { key: B.session })).json).toMatchObject({ mode: "test_money", passkey: null });
  });

  it("refuses a POST that comes from another site", async () => {
    for (const r of posts) {
      const res = await c.req("POST", at(r.path), { key: A.session, body: {}, headers: { origin: "https://elsewhere.example" } });
      expect(res.status, r.path).toBe(403);
      expect(res.json.error).toBe("this request came from another site");
    }
  });
});

describe("what an upload must be", () => {
  const upload = (body: unknown) => c.req("POST", "/v1/engine/documents", { key: A.session, body });
  const count = async () => ((await c.req("GET", "/v1/engine/invoices", { key: A.session })).json.items as unknown[]).length;

  it("refuses a body over the cap, more than 15 MB of document, and what is not base64, a file name or a PDF", async () => {
    const before = await count();
    // The whole body: at most 22,000,000 bytes.
    const big = await c.req("POST", "/v1/engine/documents", { key: A.session, raw: `{"filename":"big.pdf","base64":"${"A".repeat(22_000_000)}"}` });
    expect(big.status).toBe(400);
    expect(big.json.error).toBe("the body is larger than 22000000 bytes");
    // The document itself: at most 15 MB once decoded.
    const large = await upload({ filename: "large.pdf", base64: Buffer.alloc(15 * 1024 * 1024 + 1, 0x20).toString("base64") });
    expect(large.status).toBe(400);
    expect(large.json.error).toMatch(/larger than 15 MB/);

    expect((await upload({ filename: "x.pdf", base64: "not base64!" })).status).toBe(400);
    expect((await upload({ filename: "x.pdf", base64: `${"A".repeat(4_000_000)}!AAA` })).status).toBe(400);
    expect((await upload({ filename: "x.pdf", base64: `${b64(bytes)}=` })).status).toBe(400);
    expect((await upload({ filename: "x.pdf", base64: `-${b64(bytes).slice(1)}` })).status).toBe(400);
    expect((await upload({ filename: "x.pdf", base64: "" })).status).toBe(400);
    expect((await upload({ filename: "", base64: b64(bytes) })).status).toBe(400);
    expect((await upload({ filename: "x".repeat(201), base64: b64(bytes) })).status).toBe(400);
    expect((await upload({ filename: "x.pdf", base64: b64(bytes), tenant: B.id })).status).toBe(400);
    // What the inbox itself refuses comes back in its own words, as a request that does not fit (never a 500).
    const text = await upload({ filename: "notes.txt", base64: b64(Buffer.from("just some words")) });
    expect(text.status).toBe(400);
    expect(text.json.error).toMatch(/^notes\.txt is not a PDF.*nothing was filed$/);
    expect(await count()).toBe(before);
  });
});

describe("erasing a person and purging a closed company reach the company's engine", () => {
  it("erasing the person revokes their approval passkey and drops their name from it", async () => {
    const e = testCloud({ engine: true });
    try {
      const t = await e.tenant("echo");
      const second = await e.req("POST", "/v1/users", { key: t.session, body: { display_name: "Second Owner", role: "owner" } });
      const other = await listedSession(e, { tenantId: t.id, userId: second.json.id as string, role: "owner" });
      const own = new FakeAuthenticator();
      const start = await e.req("POST", "/v1/engine/passkey/start", { key: t.session });
      const done = await e.req("POST", "/v1/engine/passkey/finish", { key: t.session, body: { code: start.json.code, credential: own.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
      expect(done.status, JSON.stringify(done.json)).toBe(200);
      expect((await e.req("GET", "/v1/engine", { key: other })).json.passkey).toEqual({ credential_id: own.credentialId, label: "Owner" });

      expect((await e.req("POST", `/v1/users/${t.owner}/erase`, { key: other })).status).toBe(200);
      expect((await e.req("GET", "/v1/engine", { key: other })).json.passkey).toBeNull();
      expect(JSON.stringify(await e.env.engine!(t.id).status())).not.toContain("Owner");
    } finally { e.close(); }
  });

  it("erasing a person revokes only their own passkey, never that of a living person with the same name", async () => {
    const e = testCloud({ engine: true });
    try {
      const t = await e.tenant("namesake");
      // Display names are free text: a second owner may be called "Owner" too, and never enrolled an engine passkey.
      const second = await e.req("POST", "/v1/users", { key: t.session, body: { display_name: "Owner", role: "owner" } });
      expect(second.status).toBe(201);
      const own = new FakeAuthenticator();
      const start = await e.req("POST", "/v1/engine/passkey/start", { key: t.session });
      expect((await e.req("POST", "/v1/engine/passkey/finish", { key: t.session, body: { code: start.json.code, credential: own.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);

      expect((await e.req("POST", `/v1/users/${second.json.id as string}/erase`, { key: t.session })).status).toBe(200);
      expect((await e.req("GET", "/v1/engine", { key: t.session })).json.passkey).toEqual({ credential_id: own.credentialId, label: "Owner" });
      const events = (await e.env.engine!(t.id).events(0, 200)).items.map((x) => x.event);
      expect(events).not.toContain("passkey.revoked");
    } finally { e.close(); }
  });

  it("an engine that fails the revocation: the erase says so, the export parts still go, and erasing again finishes it", async () => {
    const e = testCloud({ engine: true });
    try {
      const t = await e.tenant("retry");
      const second = await e.req("POST", "/v1/users", { key: t.session, body: { display_name: "Second Owner", role: "owner" } });
      const other = await listedSession(e, { tenantId: t.id, userId: second.json.id as string, role: "owner" });
      const own = new FakeAuthenticator();
      const start = await e.req("POST", "/v1/engine/passkey/start", { key: t.session });
      expect((await e.req("POST", "/v1/engine/passkey/finish", { key: t.session, body: { code: start.json.code, credential: own.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
      // A staged export holds the person's data as it was: the erase ends it, and its parts leave the store.
      expect((await e.req("POST", "/v1/export/staged", { key: t.key })).status).toBe(201);
      const parts = async () => (await e.env.blobs.list(`exports/${t.id}/`)).length;
      expect(await parts()).toBeGreaterThan(0);

      const real = e.env.engine!;
      let away = true;
      // The engine is a proxy (test/support/cloud.ts): only forgetPasskey is replaced, every other call goes through.
      e.env.engine = (id) => new Proxy(real(id), { get: (inner, name) => name !== "forgetPasskey" ? Reflect.get(inner, name) : async (person: string) => {
        if (away) throw new Error("the object is away");
        return inner.forgetPasskey(person);
      } });
      const first = await e.req("POST", `/v1/users/${t.owner}/erase`, { key: other });
      expect(first.status).toBe(502);
      expect(first.json.error).toMatch(/erased.*approval passkey.*erase again/);
      expect(first.json.error).not.toContain("the object is away");
      expect(await parts()).toBe(0);
      expect((await e.req("GET", "/v1/engine", { key: other })).json.passkey).toEqual({ credential_id: own.credentialId, label: "Owner" });

      away = false;
      const again = await e.req("POST", `/v1/users/${t.owner}/erase`, { key: other });
      expect(again.status).toBe(409);
      expect(again.json.error).toMatch(/already erased/);
      expect((await e.req("GET", "/v1/engine", { key: other })).json.passkey).toBeNull();
      expect(JSON.stringify(await real(t.id).status())).not.toContain("Owner");
    } finally { e.close(); }
  });

  it("the purge goes on past a company whose engine will not wipe, and leaves that one for the next run", async () => {
    const e = testCloud({ engine: true });
    try {
      const a = await e.tenant("alpha");
      const b = await e.tenant("bravo");
      for (const t of [a, b]) expect((await e.req("POST", "/v1/close", { key: t.key })).status).toBe(200);
      const purge = (await import("../cloud/src/privacy.js")).purgeExpired;
      let away = true;
      const engine = (id: string) => ({ wipe: async () => { if (away && id === a.id) throw new Error("the object is away"); } });
      const day = new Date("2034-01-01T12:00:00Z");
      expect(await purge(e.env.sql, e.env.blobs, day, engine)).toEqual([b.id]);
      const name = async (id: string) => (await e.env.sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ?", [id]))?.name;
      expect(await name(b.id)).toBe("[purged]");
      expect(await name(a.id)).not.toBe("[purged]");
      away = false;
      expect(await purge(e.env.sql, e.env.blobs, day, engine)).toEqual([a.id]);
    } finally { e.close(); }
  });

  it("the purge of a closed company wipes its engine: its ledger, documents and passkey go with its rows", async () => {
    const e = testCloud({ engine: true });
    try {
      const t = await e.tenant("foxtrot");
      expect((await e.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: "bergtex.pdf", base64: b64(bytes) } })).status).toBe(200);
      expect(await e.env.engine!(t.id).invoices()).toHaveLength(1);
      expect((await e.req("POST", "/v1/close", { key: t.key })).status).toBe(200);
      const purge = (await import("../cloud/src/privacy.js")).purgeExpired;
      expect(await purge(e.env.sql, e.env.blobs, new Date("2034-01-01T12:00:00Z"), e.env.engine)).toEqual([t.id]);
      // Purged: its engine never opens again (cloud/src/engine/openable.ts, 22 Dec 2026), so nothing of it can come back.
      await expect(e.env.engine!(t.id).invoices()).rejects.toThrow(/was erased: its engine does not open again/);
    } finally { e.close(); }
  });
});

describe("the engine's limit on reading the events, through the route", () => {
  it("answers 429 slow_down with retry_ms when the company's engine says to slow down", async () => {
    const c = testCloud({ engine: true });
    try {
      const t = await c.tenant("slowly");
      const wired = c.env.engine!;
      c.env.engine = (tenantId) => ({ ...wired(tenantId), events: async () => { throw new SlowDown(600, "slow down: at most 2 reads of the events a second"); } });
      const r = await c.req("GET", "/v1/engine/events?after=0", { key: t.session });
      expect(r.status).toBe(429);
      expect(r.json).toEqual({ error: "slow down: at most 2 reads of the events a second", code: "slow_down", retry_ms: 600, request_id: expect.any(String) });
    } finally { c.close(); }
  });
});

describe("a cloud with no engine wired", () => {
  it("answers 404 on every engine route, whoever asks", async () => {
    const off = testCloud();
    try {
      const t = await off.tenant("plain");
      expect(ENGINE_ROUTES).toHaveLength(107); // 1 Jan 2027: which order an invoice is for, and that taken back;  29 Dec 2026: a practice supplier;  26 Dec 2026: the differences with the bank, and what people do with one;  24 Dec 2026: a bill paid another way, closed and opened again; 24 Dec 2026: a payment taken out of a batch; 25 Dec 2026: the approval log. 25 Dec 2026: the re-enrolments that wait, and the TPM's answer (P07-020); a laptop's evidence (P05-009), a measurement taken back (P05-033). 25 Dec 2026: the stopped files, one let in, one deleted. 25 Dec 2026: purchase orders (read, an order, what arrived, its close, a list); governance, 24 Dec 2026; 24 Dec 2026: a file for the own bank that was never uploaded; 22 Dec 2026: how a bill is booked, and its change. 24 Dec 2026: a supplier's correction set aside. 24 Dec 2026: the bills to call about, what is signed and the note; 22 Dec 2026: a bill its supplier collects, released by an owner, and a phone number an owner found (the call-back); 22 Dec: a person's correction and Read again; the two ways out of a held invoice; a person's stop of all payments. 22 Dec 2026 (governance): a contact person's export and erasure. 22 Dec: a flagged bank statement line an owner checked; the company's own account for bank files (read, set); the payees and what each one's bank said. 21 Dec (round 7): an invoice's rejection, a copy's release, the payee's bank asked again, and their one-time passkey confirmation. 12 Dec: the remote attestation view (X-591-053); a lost laptop's re-enrolment (request, confirm, cancel, P07-020); the money SLO view (X-PLAN-103). 12 Dec (P07-020): a lost laptop's re-enrolment (request, confirm, cancel); (X-PLAN-103) the money SLO view. 10 Dec (X-PLAN-098): the Security settings area (read, change). 10 Dec (X-PLAN-062): the call-back (a contact, the queue, a task opened, the statement, the outcome). 4 Dec: the attestation feed (a laptop pinned, a nonce, a quote). 4 Dec: a lost leg's recovery (request, confirm, cancel). 4 Dec: the approver-key log (read). 4 Dec: the post-quantum leg (start, finish, revoke, and the worker leg's wraps). camt.053: importing a bank statement. v1.7.0: the bank file's read; the payment dossier and shadow mode, both read only. 30 Nov: cancel and the cancel window; release, the confirmation's hold; the clerk's queue and work
      for (const key of [t.session, t.key]) {
        for (const r of ENGINE_ROUTES) {
          const res = await off.req(r.method, at(r.path), { key, ...(r.method === "POST" ? { body: {} } : {}) });
          // A key never approves (docs/security/roles.md): it is refused before the engine is asked whether it is there.
          if (key === t.key && r.need === "approve") { expect(res.status, `${r.method} ${r.path}`).toBe(403); continue; }
          // A supplier contact (X-PLAN-062) is a signed-in owner's with a fresh passkey assertion: the router's step-up gate
          // (cloud/src/stepUp.ts ASSERTION_ROUTES, SESSION_ONLY_ROUTES) refuses a key and a session without one before the engine is asked.
          // So is letting a held payment go (22 Dec), the approver's.
          if (r.path === "/v1/engine/supplier-contacts" || r.path === "/v1/engine/callbacks/accounts/{id}/phone" || r.path === "/v1/engine/supplier-contacts/{id}/erase" || r.path === "/v1/engine/proposals/{id}/release" || r.path === "/v1/engine/stopped-files/{id}/let-in") { expect(res.status, `${r.method} ${r.path}`).toBe(403); continue; }
          // Round 7's routes that end a hold refuse a key at the router too (cloud/src/stepUp.ts BOUND_ACTION_ROUTES).
          if (key === t.key && (BOUND_ACTION_ROUTES.has(`${r.method} ${r.path}`) || SESSION_WRITE_ROUTES.has(`${r.method} ${r.path}`))) { expect(res.status, `${r.method} ${r.path}`).toBe(403); continue; }
          expect(res.status, `${r.method} ${r.path}`).toBe(404);
          expect(res.json.code).toBe("not_found");
        }
      }
    } finally { off.close(); }
  });
});

describe("the archive in the cloud's document store", () => {
  it("keeps every file under the company's own prefix, whatever the path says, and never two paths under one key", () => {
    const t = "t_abcdefgh";
    expect(vaultKey(t, "Northwind B.V./2026/2026-Q4/Betalingen/2026-11-02 Bergtex Textil GmbH BTX-2026-21.pdf"))
      .toBe("t/t_abcdefgh/vault/Northwind_20B.V./2026/2026-Q4/Betalingen/2026-11-02_20Bergtex_20Textil_20GmbH_20BTX-2026-21.pdf");
    // Every key is letters, digits, dots, dashes and underscores between slashes, and none holds "..".
    const paths = ["a b/c", "a_20b/c", "a_b/c", "a/b c", "Müller & Söhne/é.pdf", "Muller _26 Sohne/e.pdf", "a..b/c", "a._2eb/c", "a.b/c", "名前/请求.pdf"];
    const keys = paths.map((p) => vaultKey(t, p));
    expect(new Set(keys).size).toBe(paths.length);
    for (const k of keys) {
      expect(k).toMatch(/^t\/t_abcdefgh\/vault\/[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/);
      expect(k).not.toContain("..");
    }
    for (const bad of ["", "/a", "a//b", "a/", "../x", "a/../../x", "a/./b"]) expect(() => vaultKey(t, bad), bad).toThrow(/not a path in the vault/);
    expect(() => blobVault(c.env.blobs, "t_x/../t_other")).toThrow(/company id/);
  });

  it("creates a file once, checks its hash, and rewrites only an index", async () => {
    const sink = blobVault(c.env.blobs, "t_sinktest1");
    const pdf = Buffer.from("%PDF-1.4 one");
    const path = "Sink Test Co/2026/2026-Q4/Inkoopfacturen/Ünï & Co/2026-11-02 X-1 EUR 1.00.pdf";
    expect(await sink.stat(path)).toBeNull();
    await expect(sink.create(path, pdf, sha256(Buffer.from("other")), "application/pdf")).rejects.toThrow(/do not match their hash/);
    await sink.create(path, pdf, sha256(pdf), "application/pdf");
    expect(await sink.stat(path)).toEqual({ sha256: sha256(pdf), bytes: pdf.length });
    expect((await sink.read!(path))!.equals(pdf)).toBe(true);
    await expect(sink.create(path, pdf, sha256(pdf), "application/pdf")).rejects.toThrow(/already in the vault/);
    await expect(sink.create(path, Buffer.from("%PDF-1.4 two"), sha256(Buffer.from("%PDF-1.4 two")))).rejects.toThrow(/already in the vault/);
    expect((await sink.read!(path))!.equals(pdf)).toBe(true);

    const index = "Sink Test Co/2026/index.json";
    expect(await sink.readIndex(index)).toBeNull();
    await sink.writeIndex(index, "{\"files\":[]}\n");
    await sink.writeIndex(index, "{\"files\":[1]}\n");
    expect(await sink.readIndex(index)).toBe("{\"files\":[1]}\n");
    // Another company's sink sees none of it.
    expect(await blobVault(c.env.blobs, "t_sinktest2").stat(path)).toBeNull();
    expect((await c.env.blobs.list("t/t_sinktest1/vault/")).length).toBe(2);
  });
});

describe("the Worker's bundle", () => {
  it("does not hold the engine: the routes know its interface only", async () => {
    // What the Worker's entry point reaches by static imports (packages left out). The engine (src/engine, src/ap,
    // src/executors, better-sqlite3 through src/db) arrives only where a host loads it: never from the route table.
    const out = await build({ entryPoints: ["cloud/src/worker.ts"], bundle: true, write: false, metafile: true, format: "esm", platform: "neutral", packages: "external", logLevel: "silent" });
    // A file of our own that arrives by import() is read on first use, not at the start: the statement of the hours saved
    // (cloud/src/savingsPdf.ts, which draws with pdfkit), the daily renewal of the sanctions list (24 Dec 2026,
    // cloud/src/sanctionsFetch.ts and sanctionsHistory.ts, with the reader of the EU's file), the daily
    // reading of the FIDO Alliance's list (26 Dec 2026, cloud/src/keyModelsFetch.ts with the check of its signature and
    // certificates), the papers a pilot ends with (keepsFile.ts and what it draws with), and the policy's rule for two names of
    // one supplier (31 Dec 2026, cloud/src/sameBill.ts: fraudCore.ts and the two word lists it reads; pure). Nothing else.
    const all = out.metafile.inputs, eager = new Set<string>(), walk = (f: string): void => { if (eager.has(f) || !all[f]) return; eager.add(f); for (const i of all[f].imports) if (i.kind !== "dynamic-import") walk(i.path); };
    walk("cloud/src/worker.ts");
    expect(Object.keys(all).filter((f) => !eager.has(f)).sort()).toEqual(["cloud/src/endReportPdf.ts", "cloud/src/keepsAccountant.ts", "cloud/src/keepsFile.ts", "cloud/src/keepsPage.ts", "cloud/src/keepsReport.ts", "cloud/src/keepsWords.ts", "cloud/src/keyModelsFetch.ts", "cloud/src/pdfLetters.gen.ts", "cloud/src/sanctionsFetch.ts", "cloud/src/sanctionsHistory.ts", "cloud/src/savingsPdf.ts",
      "src/ap/xmlStrict.ts", "src/attest/crlScope.ts", "src/attest/der.ts", "src/compliance/sanctions/euStream.ts", "src/compliance/sanctions/list.ts", "src/eidas/der.ts", "src/passkey/mds.ts", "src/passkey/mdsWhere.ts", "src/policy/fraudCore.ts", "src/policy/multilingual.ts", "src/policy/scripts.ts"]);
    const inputs = [...eager];
    expect(inputs).toContain("cloud/src/engine/routes.ts");
    // The guard reads whether a signed change loosens a rule (24 Dec 2026, src/guard/events.ts) with the policy's own words
    // for it: these files hold rules only, no database and no engine.
    const RULES = /^src\/policy\/(loosens|cardHours|deviceBoundWords|[a-zA-Z]+Rule)\.ts$/;
    expect(inputs.filter((p) => !RULES.test(p) && /^src\/(engine|ap|executors|vault|passkey|db|agents|claude|cloudsync|audit|policy|redteam)\//.test(p) || /^src\/ledger\/(core|feed)\.ts$/.test(p)
      || /^cloud\/src\/(engine\/)?node\.ts$/.test(p)).sort()).toEqual([
      // Three small modules without imports of their own (28 and 29 Dec 2026): the words before an invoice's fields, how a PDF hides text, and Claude's list prices.
      // 31 Dec 2026: the question to a supplier, and the one list of what a row of the log may show; both pure, both import from src/lib only.
      "src/ap/labels.ts", "src/ap/pdfHidden.ts", "src/ap/supplierQuestion.ts", "src/claude/pricing.ts", "src/engine/events.ts"]);
    // By static imports, as above: a package the Worker loads lazily (import(), on first use) is not on its start path.
    const packages = new Set(inputs.flatMap((f) => all[f]!.imports.filter((x) => x.external && x.kind !== "dynamic-import").map((x) => x.path)));
    for (const heavy of ["better-sqlite3", "pdfkit", "unpdf", "viem", "playwright", "@anthropic-ai/sdk", "@simplewebauthn/server"]) expect(packages.has(heavy), heavy).toBe(false);
    // The one lazy load of a heavy package: the vetted WebAuthn library (ASVS V1.2.3), from worker/src/webauthn.ts only.
    const lazy = Object.entries(out.metafile.inputs).flatMap(([f, i]) => i.imports.filter((x) => x.external && x.kind === "dynamic-import" && x.path.startsWith("@simplewebauthn/")).map((x) => `${f} ${x.path}`));
    expect(lazy.sort()).toEqual(["worker/src/webauthn.ts @simplewebauthn/server", "worker/src/webauthn.ts @simplewebauthn/server/helpers"]);
  });
});
