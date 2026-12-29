// The out-of-band call-back in Purser Cloud (X-PLAN-062; docs/security/fraud-defense.md "1. The call-back"), through
// the cloud's own routes and a real company's engine (cloud/src/engine/node.ts with Purser Cloud's own defaults:
// secureDefaults, so payee.callback_verify is on, the cancel window 10 minutes and four eyes on). The routes
// (cloud/src/engine/routes.ts): POST /v1/engine/supplier-contacts, GET /v1/engine/callbacks, POST
// /v1/engine/callbacks/open, GET /v1/engine/callbacks/{id}/statement, POST /v1/engine/callbacks/{id}/outcome; the
// engine's side (src/engine/host.ts, src/engine/callbacks.ts) calls the library (src/policy/callbackVerify.ts).
// Refusals first: the payment to a new supplier's account is refused by the execution guard until a CONFIRMED
// call-back; a key (an agent), a viewer, an OIDC-less clerk without a passkey cannot record; another company cannot
// see or record; a contact added after the change is refused; a forged, foreign or mismatched assertion is refused; a
// replayed one is refused; a DENIED outcome keeps the account held. Then a CONFIRMED call-back recorded with a person's
// own passkey lets the very payment run, once. Test money, the stand-in bank; nothing reaches the network.
import { createHash } from "node:crypto";
import { holdsNumber } from "./helpers/holdsNumber.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CALLBACK_CONTACT_SOURCES, CALLBACK_OUTCOME_CODES } from "../cloud/src/engine/routes.js";
import { ASSERTION_ROUTES, SESSION_ONLY_ROUTES } from "../cloud/src/stepUp.js";
import { consolePage } from "../cloud/src/console.js";
import type { DB } from "../src/db/open.js";
import { CALLBACK_OUTCOMES, CALLBACK_TAG, CONTACT_SOURCES, callbackChallenge } from "../src/policy/callbackVerify.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { AirwallexAmbiguous } from "../src/airwallex/client.js";
import { ibanSha } from "../src/agents/invoice.js";
import { addSupplierContact, openCallbackTask } from "../src/policy/callbackVerify.js";
import { notePrinted } from "../src/policy/printedContacts.js";
import { pdfOf } from "./fakes/pdf.js";
import { listedSession, addPerson, ORIGIN, RP, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const invoice = (vendor: string, no: string, iban: string, bic: string) => `${vendor}
BTW-nummer: NL123456789B01
Factuur
Factuurnummer: ${no}
Factuurdatum: 07-11-2026
Vervaldatum: 08-01-2027
Subtotaal € 400,00
BTW 21% € 84,00
Totaal te betalen € 484,00
IBAN: ${iban}
BIC: ${bic}
Betalingskenmerk: ${no}`;
const ZEELAND = "Zeeland Verpakkingen B.V.";
const KUSTWERK = "Kustwerk Logistiek B.V.";
const KNOWN_PHONE = "+31 113 555 0142";

const ledgers = new Map<string, DB>();
let c: TestCloud;
let A: TestTenant;
let B: TestTenant;
let olga: TestPerson;
let clerk: TestPerson;
let viewer: string;
let viewerId = "";
let reader: string;
/** Owner one (the company's first approval key) and Olga, a second owner (her key vouched for, past its cooling-off). */
const phone = new FakeAuthenticator();
const olgaKey = new FakeAuthenticator();
let counter = 0;
const sign = (k: FakeAuthenticator, challenge: string) => k.sign({ challenge, origin: ORIGIN, rpId: RP, counter: ++counter });
let s1 = "";
let s2 = "";
let paymentId = "";
let taskId = "";
/** B's owner's own approval key (B's company, its own engine). */
const bKey = new FakeAuthenticator();

/** Time moves on (the engine's clock and Date alike); the sessions (15 minutes) are signed in again. */
async function later(min: number): Promise<void> {
  c.clock.now = new Date(c.clock.now.getTime() + min * 60_000);
  vi.setSystemTime(c.clock.now);
  s1 = await signIn(c, "northwind", A.ownerPasskey);
  s2 = await signIn(c, "northwind", olga.passkey);
  clerk.session = await signIn(c, "northwind", clerk.passkey);
  viewer = await listedSession(c, { tenantId: A.id, userId: viewerId, role: "viewer" });
  B.session = await signIn(c, "bravo", B.ownerPasskey);
}

async function enrol(session: string, k: FakeAuthenticator, by?: FakeAuthenticator): Promise<number> {
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: session });
  const credential = k.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP });
  const first = await c.req("POST", "/v1/engine/passkey/finish", { key: session, body: { code: s.json.code, credential } });
  if (first.status !== 409 || !by) return first.status;
  return (await c.req("POST", "/v1/engine/passkey/finish", { key: session, body: { code: s.json.code, credential, endorsement: sign(by, (first.json.endorse as { challenge: string }).challenge) } })).status;
}

const addContact = async (session: string, vendor: string, value = KNOWN_PHONE, headers?: Record<string, string>) =>
  c.req("POST", "/v1/engine/supplier-contacts", { key: session, headers: headers ?? await stepUpHeaders(c, session, A.ownerPasskey), body: { vendor, kind: "phone", value, source: "contract", source_ref: "Raamovereenkomst 2025" } });

/**
 * A new supplier's invoice through the routes: uploaded, the supplier added (two people's passkeys: four eyes on a payee
 * at any amount), its payment approved, its cancel window over and its hold for the confirmation released. Answers the
 * payment's proposal id and what the release ran (the execution guard's answer).
 */
async function newSupplier(vendor: string, no: string, iban: string, bic: string, apId: string): Promise<void> {
  const up = await c.req("POST", "/v1/engine/documents", { key: s1, body: { filename: `${no}.pdf`, base64: Buffer.from(await pdfOf(invoice(vendor, no, iban, bic))).toString("base64") } });
  expect(up.json.invoice, JSON.stringify(up.json)).toMatchObject({ id: apId, status: "needs_vendor" });
  const sup = await c.req("POST", `/v1/engine/invoices/${apId}/supplier`, { key: s1, body: { how: "Called the finance desk on the number in our 2025 framework contract", street: "Havenweg 1", city: "Vlissingen", postcode: "4381 AA" } });
  expect(sup.status, JSON.stringify(sup.json)).toBe(201);
  const add = sup.json.proposal as { id: string; terms_sha256: string; challenge: string };
  expect((await c.req("POST", `/v1/engine/proposals/${add.id}/approve`, { key: s1, body: { terms_sha256: add.terms_sha256, credential: sign(phone, add.challenge) } })).json.status).toBe("cosigned");
  // The portal's seal (cloud/src/consolePayment.ts sealStateOf) reads who signed from here: this person's own key, and not the next one's.
  const by = ((await c.req("GET", `/v1/engine/proposals/${add.id}`, { key: s2 })).json.proposal as { cosigned_by?: string[] }).cosigned_by!;
  const keysOf = async (key: string) => ((await c.req("GET", "/v1/engine", { key })).json.my_passkeys as { credential_id: string }[]).map((k) => k.credential_id);
  expect(by).toHaveLength(1);
  expect(await keysOf(s1)).toContain(by[0]);
  expect(await keysOf(s2)).not.toContain(by[0]);
  expect((await c.req("POST", `/v1/engine/proposals/${add.id}/approve`, { key: s2, body: { terms_sha256: add.terms_sha256, credential: sign(olgaKey, add.challenge) } })).json.status).toBe("approved");
}

/** The invoice's payment filed and approved with Olga's passkey: it waits in the 10-minute cancel window. */
async function approvedPayment(apId: string): Promise<string> {
  const pay = await c.req("POST", `/v1/engine/invoices/${apId}/pay`, { key: s1 });
  expect(pay.status, JSON.stringify(pay.json)).toBe(200);
  const p = pay.json.proposal as { id: string; kind: string; terms_sha256: string; challenge: string };
  expect(p.kind).toBe("supplier_payment");
  const ok = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: s2, body: { terms_sha256: p.terms_sha256, credential: sign(olgaKey, p.challenge) } });
  expect(ok.json).toMatchObject({ status: "approved", cooldown_until: expect.any(String) });
  return p.id;
}

/** A new supplier's invoice through the routes, its payment approved, its cancel window over and its hold released. */
async function newSupplierPayment(vendor: string, no: string, iban: string, bic: string, apId: string): Promise<{ id: string; settled: { error: string | null; transfer_status: string | null } }> {
  await newSupplier(vendor, no, iban, bic, apId);
  const id = await approvedPayment(apId);
  await later(11);
  const rel = await c.req("POST", `/v1/engine/proposals/${id}/release`, { key: s1, headers: await stepUpHeaders(c, s1, A.ownerPasskey) });
  expect(rel.status, JSON.stringify(rel.json)).toBe(200);
  return { id, settled: rel.json.settled as { error: string | null; transfer_status: string | null } };
}

/** A call-back opened for the vendor's waiting account and recorded CONFIRMED with Olga's passkey. */
async function confirmCallback(vendor: string): Promise<string> {
  const w = (await queue()).waiting.find((x) => x.vendor === vendor)!;
  const open = await c.req("POST", "/v1/engine/callbacks/open", { key: s1, body: { account: w.account_id } });
  expect(open.status, JSON.stringify(open.json)).toBe(201);
  const id = (open.json.task as { task_id: string }).task_id;
  const st = await statement(s2, id, "CONFIRMED_ON_KNOWN_CONTACT");
  expect((await record(s2, id, { outcome: "CONFIRMED_ON_KNOWN_CONTACT", recorded_at: st.json.recorded_at, credential: sign(olgaKey, st.json.challenge as string) })).json).toMatchObject({ lifted: true });
  return id;
}

/** Every call the payment makes at the stand-in bank, counted while `fn` runs (the bank is FakeAirwallex in this process). */
const RAIL_CALLS = ["createPayoutTransfer", "createTransfer", "findTransferByRequestIdStrict", "findTransferByRequestId"] as const;
async function bankCalls<T>(fn: () => Promise<T>): Promise<{ out: T; calls: number }> {
  const proto = FakeAirwallex.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
  const real = RAIL_CALLS.map((m) => [m, proto[m]!] as const);
  let calls = 0;
  for (const [m, f] of real) proto[m] = function (this: unknown, ...a: unknown[]) { calls++; return f.apply(this, a); };
  try { return { out: await fn(), calls }; } finally { for (const [m, f] of real) proto[m] = f; }
}

/** An ECDSA P-256 signature (DER) as its high-S twin: (r, n - s), as valid, with other bytes. */
function highS(sigB64u: string): string {
  const N = BigInt("0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551");
  const der = Buffer.from(sigB64u, "base64url");
  const rLen = der[3]!;
  const r = der.subarray(4, 4 + rLen);
  const sLen = der[5 + rLen]!;
  const s = BigInt(`0x${der.subarray(6 + rLen, 6 + rLen + sLen).toString("hex")}`);
  let hex = (N - s).toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  let s2b = Buffer.from(hex, "hex");
  if (s2b[0]! & 0x80) s2b = Buffer.concat([Buffer.from([0]), s2b]);
  const body = Buffer.concat([Buffer.from([0x02, r.length]), r, Buffer.from([0x02, s2b.length]), s2b]);
  return Buffer.concat([Buffer.from([0x30, body.length]), body]).toString("base64url");
}

const payments = async () => ((await c.req("GET", "/v1/payments", { key: s1 })).json.items as { status: string; invoice_no: string }[]);
const queue = async (session = s1) => (await c.req("GET", "/v1/engine/callbacks", { key: session })).json as {
  on: boolean; outcomes: string[]; tasks: { task_id: string; status: string; account: string; contact: { contact_id: string; value: string } | null }[];
  waiting: { account_id: string; vendor: string; account: string; reason: string; contact: { contact_id: string; value: string } | null; no_contact: string | null; denied: string | null }[];
  done: { task_id: string; status: string; outcome: string; person: string }[]; contacts: { contact_id: string; vendor: string }[] };
const statement = (session: string, id: string, outcome: string) => c.req("GET", `/v1/engine/callbacks/${id}/statement?outcome=${outcome}`, { key: session });
const record = (session: string, id: string, body: Record<string, unknown>) => c.req("POST", `/v1/engine/callbacks/${id}/outcome`, { key: session, body });
const audits = (event: string) => (ledgers.get(A.id)!.prepare("SELECT subject, payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { subject: string; payload_json: string }[]);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  c = testCloud({ engine: true, secureDefaults: true, onLedger: (t, db) => { ledgers.set(t, db); } });
  vi.setSystemTime(c.clock.now);
  A = await c.tenant("northwind");
  B = await c.tenant("bravo");
  for (const t of [A, B]) expect((await c.req("POST", "/v1/company", { key: t.session, body: { language: "en" } })).status).toBe(200);
  olga = await addPerson(c, "northwind", A.session, "owner", "Olga Second");
  clerk = await addPerson(c, "northwind", A.session, "clerk", "Carl Clerk");
  const v = await c.req("POST", "/v1/users", { key: A.session, body: { display_name: "Vera Viewer", role: "viewer" } });
  viewerId = v.json.id as string;
  reader = (await c.req("POST", "/v1/keys", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { name: "agent read", scopes: ["read"] } })).json.api_key as string;
  expect(await enrol(A.session, phone)).toBe(200);
  expect(await enrol(olga.session, olgaKey, phone)).toBe(200);
  expect(await enrol(B.session, bKey)).toBe(200);
  // Olga's key, vouched for by the first, cools off 72 hours before it approves or records anything.
  await later(73 * 60);
});
afterAll(() => { c.close(); vi.useRealTimers(); });

describe("the routes' fixed lists are the library's", () => {
  it("the contact sources and outcome codes are the library's own; adding a contact is a signed-in owner's, with a fresh assertion", () => {
    expect([...CALLBACK_CONTACT_SOURCES]).toEqual([...CONTACT_SOURCES]);
    expect([...CALLBACK_OUTCOME_CODES]).toEqual([...CALLBACK_OUTCOMES]);
    expect(ASSERTION_ROUTES.has("POST /v1/engine/supplier-contacts") && SESSION_ONLY_ROUTES.has("POST /v1/engine/supplier-contacts")).toBe(true);
    const found = "POST /v1/engine/callbacks/accounts/{id}/phone";
    expect(ASSERTION_ROUTES.has(found) && SESSION_ONLY_ROUTES.has(found)).toBe(true);
  });
});

describe("a real company's payment to a new supplier's account, through Purser Cloud's routes", () => {
  it("a contact is added to the master data by a signed-in owner with a fresh passkey assertion, never by a key or without the assertion", async () => {
    // Refusals first: a key (an agent's), the clerk, and an owner's session without a fresh assertion.
    const body = { vendor: ZEELAND, kind: "phone", value: KNOWN_PHONE, source: "contract" };
    expect((await c.req("POST", "/v1/engine/supplier-contacts", { key: A.key, body })).status).toBe(403);
    expect((await c.req("POST", "/v1/engine/supplier-contacts", { key: clerk.session, body })).status).toBe(403);
    const noStep = await c.req("POST", "/v1/engine/supplier-contacts", { key: s1, body });
    expect(noStep.json.code).toBe("step_up_required");
    const added = await addContact(s1, ZEELAND);
    expect(added.status, JSON.stringify(added.json)).toBe(201);
    expect(added.json.contact).toMatchObject({ contact_id: "K-0001", vendor: ZEELAND, kind: "phone", value: KNOWN_PHONE, source: "contract" });
    expect((await queue()).contacts).toEqual([expect.objectContaining({ contact_id: "K-0001", vendor: ZEELAND, value: KNOWN_PHONE })]);
    // "invoice" and "email" are not sources; free text beside the fields is refused.
    for (const bad of [{ ...body, source: "invoice" }, { ...body, source: "email" }, { ...body, note: "call me" }]) {
      expect((await c.req("POST", "/v1/engine/supplier-contacts", { key: s1, headers: await stepUpHeaders(c, s1, A.ownerPasskey), body: bad })).status, JSON.stringify(bad)).toBe(400);
    }
    // Every owner is told, without the number.
    const told = audits("callback.contact_added");
    expect(told).toHaveLength(1);
    expect(JSON.parse(told[0]!.payload_json)).toMatchObject({ vendor: ZEELAND, source: "contract", by: A.owner });
    expect(holdsNumber(told[0]!.payload_json, KNOWN_PHONE)).toBe(false);
  });

  it("is refused by the execution guard until a call-back: nothing is paid, and the account waits in the queue with the contact from before the change", async () => {
    await later(1);
    const out = await newSupplierPayment(ZEELAND, "ZV-4471", "NL91 ABNA 0417 1643 00", "ABNANL2A", "AP-0001");
    paymentId = out.id;
    expect(out.settled).toMatchObject({ transfer_status: null, error: expect.stringMatching(new RegExp(`^${paymentId}: call-back: ${ZEELAND}'s account …4300 is new or changed and has no call-back confirmed on a known contact`)) });
    expect(await payments()).toEqual([]);
    // Trying again changes nothing while no call-back stands.
    const again = await c.req("POST", `/v1/engine/proposals/${paymentId}/retry`, { key: s1 });
    expect(again.json).toMatchObject({ status: "retried", settled: { error: expect.stringMatching(/call-back/) } });
    expect(await payments()).toEqual([]);
    const q = await queue();
    expect(q.on).toBe(true);
    expect(q.outcomes).toEqual([...CALLBACK_OUTCOMES]);
    expect(q.tasks).toEqual([]);
    expect(q.waiting).toEqual([expect.objectContaining({ account_id: "C-0001", vendor: ZEELAND, account: "IBAN NL91…4300", reason: "new_payee", contact: expect.objectContaining({ contact_id: "K-0001", value: KNOWN_PHONE }), no_contact: null, denied: null })]);
  });

  it("a contact added after the change is refused for its call-back, with the reason; the one from before is used", async () => {
    expect((await addContact(s1, ZEELAND, "+31 6 1234 5678")).status).toBe(201);
    const refused = await c.req("POST", "/v1/engine/callbacks/open", { key: s1, body: { account: "C-0001", contact_id: "K-0002" } });
    expect(refused.status).toBe(409);
    expect(refused.json.error).toMatch(/^contact K-0002 was added at .*, after the change was requested .*: only the master data as it stood before the change counts; no call-back task was opened$/);
    expect(audits("callback.refused").some((r) => r.subject === "N-0001" && /K-0002/.test(r.payload_json))).toBe(true);
    // 404 for an account that is not one; a key cannot open one.
    expect((await c.req("POST", "/v1/engine/callbacks/open", { key: s1, body: { account: "C-0999" } })).status).toBe(404);
    expect((await c.req("POST", "/v1/engine/callbacks/open", { key: A.key, body: { account: "C-0001" } })).status).toBe(403);
    const open = await c.req("POST", "/v1/engine/callbacks/open", { key: s1, body: { account: "C-0001" } });
    expect(open.status, JSON.stringify(open.json)).toBe(201);
    const task = open.json.task as { task_id: string; status: string; contact: { contact_id: string } };
    taskId = task.task_id;
    expect(task).toMatchObject({ task_id: "CB-0001", status: "OPEN", account: "IBAN NL91…4300", change_ref: "N-0001", contact: { contact_id: "K-0001", value: KNOWN_PHONE } });
    // One open task per account.
    expect((await c.req("POST", "/v1/engine/callbacks/open", { key: s1, body: { account: "C-0001" } })).status).toBe(409);
    expect((await queue()).waiting).toEqual([]);
  });

  it("a key (an agent's), a viewer, and a person without an approval passkey cannot see the statement or record; the engine records nothing", async () => {
    const body = { outcome: "CONFIRMED_ON_KNOWN_CONTACT", recorded_at: c.clock.now.toISOString(), credential: sign(olgaKey, "x") };
    for (const key of [A.key, reader]) {
      expect((await c.req("GET", "/v1/engine/callbacks", { key })).status).toBe(403);
      expect((await statement(key, taskId, "CONFIRMED_ON_KNOWN_CONTACT")).status).toBe(403);
      expect((await record(key, taskId, body)).status).toBe(403);
    }
    expect((await c.req("GET", "/v1/engine/callbacks", { key: viewer })).status).toBe(403);
    expect((await record(viewer, taskId, body)).status).toBe(403);
    // The AP clerk sees the queue but holds no approval passkey: nothing to sign with, and a record is refused.
    expect((await queue(clerk.session)).tasks.map((t) => t.task_id)).toEqual([taskId]);
    const st = await statement(clerk.session, taskId, "CONFIRMED_ON_KNOWN_CONTACT");
    expect(st.status).toBe(403);
    expect(st.json.error).toMatch(/you hold no approval passkey/);
    const own = await statement(s2, taskId, "CONFIRMED_ON_KNOWN_CONTACT");
    const asClerk = await record(clerk.session, taskId, { outcome: "CONFIRMED_ON_KNOWN_CONTACT", recorded_at: own.json.recorded_at, credential: sign(olgaKey, own.json.challenge as string) });
    expect(asClerk.status).toBe(403);
    expect(asClerk.json).toMatchObject({ code: "refused", error: "the outcome was not signed with an approval passkey of yours in this company" });
    expect((await queue()).tasks).toEqual([expect.objectContaining({ task_id: taskId, status: "OPEN" })]);
    // A code not on the list, and a field of free text, are refused before the engine is asked.
    expect((await statement(s2, taskId, "CONFIRMED")).status).toBe(400);
    expect((await record(s2, taskId, { outcome: "CONFIRMED", recorded_at: own.json.recorded_at, credential: {} })).status).toBe(400);
    expect((await record(s2, taskId, { outcome: "CONFIRMED_ON_KNOWN_CONTACT", recorded_at: own.json.recorded_at, credential: {}, note: "they said it is fine" })).status).toBe(400);
  });

  it("another company cannot see the task, the account or the contacts, nor record its outcome", async () => {
    const theirs = (await c.req("GET", "/v1/engine/callbacks", { key: B.session })).json as { tasks: unknown[]; waiting: unknown[]; contacts: unknown[] };
    expect(theirs).toMatchObject({ on: true, tasks: [], waiting: [], contacts: [] });
    expect((await statement(B.session, taskId, "CONFIRMED_ON_KNOWN_CONTACT")).status).toBe(404);
    expect((await c.req("POST", "/v1/engine/callbacks/open", { key: B.session, body: { account: "C-0001" } })).status).toBe(404);
    // A's own statement, signed by A's person, sent with B's session: B's engine has no such task.
    const own = await statement(s2, taskId, "CONFIRMED_ON_KNOWN_CONTACT");
    const body = { outcome: "CONFIRMED_ON_KNOWN_CONTACT", recorded_at: own.json.recorded_at, credential: sign(olgaKey, own.json.challenge as string) };
    expect((await record(B.session, taskId, body)).status).toBe(404);
    // B has a call-back task of its own under the same id (laid down in B's own engine): A's signed body is still
    // refused there, and so is B's own key over A's challenge (another task, supplier and account). Both stay OPEN.
    const bdb = ledgers.get(B.id)!;
    const t0 = new Date(c.clock.now.getTime() - 86_400_000);
    addSupplierContact(bdb, { vendor: "Bravo Supply B.V.", kind: "phone", value: "+31 20 555 0177", source: "contract" }, "human", t0);
    const bTask = openCallbackTask(bdb, { vendor: "Bravo Supply B.V.", accountSha256: ibanSha("NL39RABO0300065264"), accountLast4: "5264", changeRef: "N-0001", requestedAt: c.clock.now.toISOString(), source: null, arrivedWith: "" }, "treasury", c.clock.now);
    expect(bTask.task_id).toBe(taskId);
    const asA = await record(B.session, taskId, body);
    expect(asA.status).toBe(403);
    expect(asA.json).toMatchObject({ code: "refused", error: "the outcome was not signed with an approval passkey of yours in this company" });
    const bOwn = await record(B.session, taskId, { ...body, credential: sign(bKey, own.json.challenge as string) });
    expect(bOwn.status).toBe(403);
    expect(bOwn.json.error).toMatch(/^call-back outcome refused/);
    const bq = (await c.req("GET", "/v1/engine/callbacks", { key: B.session })).json as { tasks: { task_id: string; status: string; vendor: string }[] };
    expect(bq.tasks).toEqual([expect.objectContaining({ task_id: taskId, status: "OPEN", vendor: "Bravo Supply B.V." })]);
    expect(JSON.stringify(bq)).not.toContain("Zeeland");
    expect((await queue()).tasks).toEqual([expect.objectContaining({ task_id: taskId, status: "OPEN", vendor: ZEELAND })]);
    expect(await payments()).toEqual([]);
  });

  it("a key in its cooling-off records nothing: no statement to sign with it, and its outcome refused and audited; the task stays open", async () => {
    // Otto, a third owner, his first approval key vouched for by Olga's: it cools off 72 hours. Not by the first owner's,
    // who added and invited him (24 Dec 2026, cloud/src/keyVouch.ts).
    const invited = await addPerson(c, "northwind", s1, "owner", "Ivo Invited");
    expect(await enrol(invited.session, new FakeAuthenticator(), phone)).toBe(403);
    const otto = await addPerson(c, "northwind", s1, "owner", "Otto Third");
    const ottoKey = new FakeAuthenticator();
    expect(await enrol(otto.session, ottoKey, olgaKey)).toBe(200);
    const st = await statement(otto.session, taskId, "CONFIRMED_ON_KNOWN_CONTACT");
    expect(st.status).toBe(403);
    expect(st.json.error).toMatch(/you hold no approval passkey past its cooling-off/);
    const own = await statement(s2, taskId, "CONFIRMED_ON_KNOWN_CONTACT");
    const before = audits("callback.refused").length;
    const r = await record(otto.session, taskId, { outcome: "CONFIRMED_ON_KNOWN_CONTACT", recorded_at: own.json.recorded_at, credential: sign(ottoKey, own.json.challenge as string) });
    expect(r.status).toBe(403);
    expect(r.json).toMatchObject({ code: "refused", error: expect.stringMatching(/^this approval key is in its cooling-off until .*: it records no call-back before then$/) });
    expect(audits("callback.refused").length).toBe(before + 1);
    expect((await queue()).tasks).toEqual([expect.objectContaining({ task_id: taskId, status: "OPEN" })]);
    expect(await payments()).toEqual([]);
  });

  it("the statement is the library's: SHA-256(\"purser/callback/v1\" || outcome_sha256), over the canonical statement, for the person's own keys", async () => {
    const st = await statement(s2, taskId, "CONFIRMED_ON_KNOWN_CONTACT");
    expect(st.status, JSON.stringify(st.json)).toBe(200);
    const s = st.json.statement as Record<string, string>;
    expect(s).toMatchObject({ scheme: CALLBACK_TAG, task_id: taskId, vendor: ZEELAND, change_ref: "N-0001", contact_id: "K-0001", outcome: "CONFIRMED_ON_KNOWN_CONTACT", recorded_at: st.json.recorded_at });
    const sha = createHash("sha256").update(JSON.stringify(s, Object.keys(s).sort())).digest("hex");
    expect(st.json.outcome_sha256).toBe(sha);
    expect(st.json.challenge).toBe(createHash("sha256").update("purser/callback/v1").update(Buffer.from(sha, "hex")).digest("base64url"));
    expect(st.json.challenge).toBe(callbackChallenge(sha));
    expect(st.json).toMatchObject({ rp_id: RP, allow: [olgaKey.credentialId] });
    // No number in the statement: the contact by its hash.
    expect(holdsNumber(JSON.stringify(s), KNOWN_PHONE)).toBe(false);
  });

  it("a forged, foreign or mismatched assertion is refused and audited; the payment stays held", async () => {
    const st = await statement(s2, taskId, "CONFIRMED_ON_KNOWN_CONTACT");
    const at = st.json.recorded_at as string;
    const ch = st.json.challenge as string;
    const noAnswer = await statement(s2, taskId, "NO_ANSWER");
    const good = sign(olgaKey, ch);
    const forgedSig = { ...good, response: { ...good.response, signature: Buffer.from(Buffer.from(good.response.signature, "base64url").map((b, i) => (i === 10 ? b ^ 1 : b))).toString("base64url") } };
    const cases: [string, Record<string, unknown>, RegExp][] = [
      ["a key nobody enrolled", { outcome: "CONFIRMED_ON_KNOWN_CONTACT", recorded_at: at, credential: sign(new FakeAuthenticator(), ch) }, /not signed with an approval passkey of yours/],
      ["another person's key (the first owner's), sent by Olga", { outcome: "CONFIRMED_ON_KNOWN_CONTACT", recorded_at: at, credential: sign(phone, ch) }, /not signed with an approval passkey of yours/],
      ["Olga's key over the NO_ANSWER statement, sent as CONFIRMED", { outcome: "CONFIRMED_ON_KNOWN_CONTACT", recorded_at: noAnswer.json.recorded_at, credential: sign(olgaKey, noAnswer.json.challenge as string) }, /^call-back outcome refused/],
      ["an approval's challenge over the same hash", { outcome: "CONFIRMED_ON_KNOWN_CONTACT", recorded_at: at, credential: sign(olgaKey, createHash("sha256").update("purser/approve/v1").update(Buffer.from(st.json.outcome_sha256 as string, "hex")).digest("base64url")) }, /^call-back outcome refused/],
      ["a signature changed by one bit", { outcome: "CONFIRMED_ON_KNOWN_CONTACT", recorded_at: at, credential: forgedSig }, /^call-back outcome refused/],
      ["the right assertion for another time", { outcome: "CONFIRMED_ON_KNOWN_CONTACT", recorded_at: new Date(Date.parse(at) - 1000).toISOString(), credential: sign(olgaKey, ch) }, /^call-back outcome refused/],
    ];
    const before = audits("callback.refused").length;
    for (const [what, body, why] of cases) {
      const r = await record(s2, taskId, body);
      expect(r.status, what).toBe(403);
      expect(r.json, what).toMatchObject({ code: "refused", error: expect.stringMatching(why) });
    }
    expect(audits("callback.refused").length - before).toBe(cases.length);
    expect((await queue()).tasks).toEqual([expect.objectContaining({ task_id: taskId, status: "OPEN" })]);
    expect((await c.req("POST", `/v1/engine/proposals/${paymentId}/retry`, { key: s1 })).json).toMatchObject({ settled: { error: expect.stringMatching(/call-back/) } });
    expect(await payments()).toEqual([]);
  });

  it("a NO_ANSWER keeps it held, and the same assertion sent again is refused as a replay", async () => {
    const st = await statement(s2, taskId, "NO_ANSWER");
    const body = { outcome: "NO_ANSWER", recorded_at: st.json.recorded_at, credential: sign(olgaKey, st.json.challenge as string) };
    const r = await record(s2, taskId, body);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ lifted: false, approves: false, task: { task_id: taskId, status: "OPEN" } });
    const replay = await record(s2, taskId, body);
    expect(replay.status).toBe(403);
    expect(replay.json).toMatchObject({ code: "refused", error: "this assertion was already used: a call-back is never replayed" });
    // The same ceremony with its signature re-encoded as the high-S twin (as valid, other bytes): still a replay.
    const cred = body.credential as { response: { signature: string } };
    const twin = { ...body, credential: { ...cred, response: { ...cred.response, signature: highS(cred.response.signature) } } };
    expect(twin.credential.response.signature).not.toBe(cred.response.signature);
    const again = await record(s2, taskId, twin);
    expect(again.status).toBe(403);
    expect(again.json).toMatchObject({ code: "refused", error: "this assertion was already used: a call-back is never replayed" });
    expect(audits("callback.no_answer")).toHaveLength(1);
    expect((await c.req("POST", `/v1/engine/proposals/${paymentId}/retry`, { key: s1 })).json).toMatchObject({ settled: { error: expect.stringMatching(/call-back/) } });
    expect(await payments()).toEqual([]);
  });

  it("a CONFIRMED call-back recorded with Olga's own passkey lets the very payment run, once; replaying it changes nothing", async () => {
    const st = await statement(s2, taskId, "CONFIRMED_ON_KNOWN_CONTACT");
    const body = { outcome: "CONFIRMED_ON_KNOWN_CONTACT", recorded_at: st.json.recorded_at, credential: sign(olgaKey, st.json.challenge as string) };
    const r = await record(s2, taskId, body);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ lifted: true, approves: false, task: { task_id: taskId, status: "CONFIRMED", outcome: "CONFIRMED_ON_KNOWN_CONTACT", person: "Olga Second" } });
    expect(JSON.parse(audits("callback.confirmed")[0]!.payload_json)).toMatchObject({ vendor: ZEELAND, account_last4: "4300", person: "Olga Second" });
    // Replayed: the task is closed (409) and the assertion already taken.
    expect((await record(s2, taskId, body)).status).toBe(409);
    const ran = await c.req("POST", `/v1/engine/proposals/${paymentId}/retry`, { key: s1 });
    expect(ran.json).toMatchObject({ status: "retried", message: `${paymentId} was run again: EXECUTED`, settled: { invoice_status: "paid", transfer_status: "PAID", error: null } });
    expect((await payments()).map((p) => `${p.invoice_no} ${p.status}`)).toEqual([`ZV-4471 · ${ZEELAND} PAID`]);
    // Never twice.
    expect((await c.req("POST", `/v1/engine/proposals/${paymentId}/retry`, { key: s1 })).status).toBe(409);
    expect(await payments()).toHaveLength(1);
    const q = await queue();
    expect(q.tasks).toEqual([]);
    expect(q.done).toEqual([expect.objectContaining({ task_id: taskId, status: "CONFIRMED", person: "Olga Second" })]);
  });

  it("a DENIED_BY_SUPPLIER outcome keeps the account held: the payment is refused, and no new task reopens it", async () => {
    expect((await addContact(s1, KUSTWERK, "+31 10 555 0199")).status).toBe(201);
    await later(1);
    const out = await newSupplierPayment(KUSTWERK, "KL-0915", "NL20 INGB 0001 2345 67", "INGBNL2A", "AP-0002");
    expect(out.settled.error).toMatch(/call-back: .* has no call-back confirmed on a known contact/);
    const waiting = (await queue()).waiting.find((w) => w.vendor === KUSTWERK)!;
    const open = await c.req("POST", "/v1/engine/callbacks/open", { key: s1, body: { account: waiting.account_id } });
    expect(open.status, JSON.stringify(open.json)).toBe(201);
    const id = (open.json.task as { task_id: string }).task_id;
    const st = await statement(s2, id, "DENIED_BY_SUPPLIER");
    const r = await record(s2, id, { outcome: "DENIED_BY_SUPPLIER", recorded_at: st.json.recorded_at, credential: sign(olgaKey, st.json.challenge as string) });
    expect(r.json).toMatchObject({ lifted: false, task: { task_id: id, status: "FAILED", outcome: "DENIED_BY_SUPPLIER" } });
    const held = await c.req("POST", `/v1/engine/proposals/${out.id}/retry`, { key: s1 });
    expect(held.json).toMatchObject({ settled: { error: expect.stringMatching(new RegExp(`call-back: ${KUSTWERK} answered DENIED_BY_SUPPLIER on its known contact \\(${id}\\)`)) } });
    // The account shows as denied; a fresh task and a CONFIRMED on it still leave the denial standing.
    expect((await queue()).waiting.find((w) => w.vendor === KUSTWERK)).toMatchObject({ denied: `${id}: DENIED_BY_SUPPLIER` });
    const again = await c.req("POST", "/v1/engine/callbacks/open", { key: s1, body: { account: waiting.account_id } });
    const id2 = (again.json.task as { task_id: string }).task_id;
    const st2 = await statement(s2, id2, "CONFIRMED_ON_KNOWN_CONTACT");
    expect((await record(s2, id2, { outcome: "CONFIRMED_ON_KNOWN_CONTACT", recorded_at: st2.json.recorded_at, credential: sign(olgaKey, st2.json.challenge as string) })).json).toMatchObject({ lifted: true });
    expect((await c.req("POST", `/v1/engine/proposals/${out.id}/retry`, { key: s1 })).json).toMatchObject({ settled: { error: expect.stringMatching(/answered DENIED_BY_SUPPLIER/) } });
    expect((await payments()).filter((p) => p.invoice_no.startsWith("KL-0915"))).toEqual([]);
  });
});

// Review of 5a5ae14d (blockers 1 and 3): POST /v1/engine/proposals/{id}/retry now re-runs an approved supplier payment
// the executor refused before it began, or whose window is over; nothing else of that kind. A payment left
// EXECUTING by a crash, one still in its window or held for its confirmation, a line of a signed batch and an approval
// held for its Pay step are never run by it, and the bank is not asked at all.
// One whose run failed after an ambiguous answer is asked after first, and only then sent again under its own request id.
describe("retry of a supplier payment never sends twice, and never runs what is not its to run", () => {
  const DUINZAND = "Duinzand Handel B.V.";
  const POLDER = "Polder Partners B.V.";
  const KADE = "Kade Koffie B.V.";
  let pa = "";
  const retry = (id: string) => c.req("POST", `/v1/engine/proposals/${id}/retry`, { key: s1 });

  it("one still in its cancel window, and one held for its confirmation, answer nothing_to_retry and ask the bank nothing", async () => {
    expect((await addContact(s1, DUINZAND, "+31 70 555 0123")).status).toBe(201);
    await later(1);
    await newSupplier(DUINZAND, "DH-0042", "NL39 RABO 0300 0652 64", "RABONL2U", "AP-0003");
    await confirmCallback(DUINZAND);
    pa = await approvedPayment("AP-0003");
    const inWindow = await bankCalls(() => retry(pa));
    expect(inWindow.out.status).toBe(409);
    expect(inWindow.out.json.error).toMatch(/cancel window/);
    expect(inWindow.calls).toBe(0);
    await later(11);
    const held = await bankCalls(() => retry(pa));
    expect(held.out.status).toBe(409);
    expect(held.out.json.error).toMatch(new RegExp(`^${pa} is held: the confirmation of what was signed reached no alert target`));
    expect(held.calls).toBe(0);
    expect((await payments()).filter((p) => p.invoice_no.startsWith("DH-0042"))).toEqual([]);
  });

  it("one whose run failed on an ambiguous answer (its payout row SUBMITTING) is looked up first, then sent once more under the same request id; a second retry sends nothing", async () => {
    const proto = FakeAirwallex.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
    const real = proto.createPayoutTransfer!;
    proto.createPayoutTransfer = async () => { throw new AirwallexAmbiguous("/api/v1/transfers/create", new Error("socket hang up")); };
    try {
      const rel = await c.req("POST", `/v1/engine/proposals/${pa}/release`, { key: s1, headers: await stepUpHeaders(c, s1, A.ownerPasskey) });
      expect(rel.json, JSON.stringify(rel.json)).toMatchObject({ released: pa, settled: { error: expect.stringMatching(/no answer; outcome unknown/) } });
    } finally { proto.createPayoutTransfer = real; }
    const db = ledgers.get(A.id)!;
    expect((db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(pa) as { status: string }).status).toBe("FAILED");
    expect((db.prepare("SELECT status, transfer_id FROM transfers WHERE invoice_no LIKE 'DH-0042%'").get() as { status: string; transfer_id: string | null })).toEqual({ status: "SUBMITTING", transfer_id: null });
    // 24 Dec: while its signed time lasts. The bank is asked by its request id before anything is sent (src/payouts/neverSent.ts).
    const sent: string[] = [], look = proto.findTransferByRequestIdStrict!, find = proto.findTransferByRequestId!;
    const rid = (db.prepare("SELECT request_id AS r FROM transfers WHERE invoice_no LIKE 'DH-0042%'").get() as { r: string }).r;
    proto.findTransferByRequestIdStrict = function (this: unknown, id: unknown) { sent.push(`find:${String(id)}`); return look.call(this, id); };
    proto.findTransferByRequestId = function (this: unknown, id: unknown) { sent.push(`find:${String(id)}`); return find.call(this, id); };
    proto.createPayoutTransfer = function (this: unknown, a: unknown) { sent.push(`create:${(a as { requestId: string }).requestId}`); return real.call(this, a); };
    try {
      expect((await retry(pa)).status).toBe(200);
      expect([sent[0], sent.filter((x) => x.startsWith("create:"))]).toEqual([`find:${rid}`, [`create:${rid}`]]);
      expect((await retry(pa)).status).toBe(409);
      expect(sent.filter((x) => x.startsWith("create:"))).toHaveLength(1);
    } finally { proto.createPayoutTransfer = real; proto.findTransferByRequestIdStrict = look; proto.findTransferByRequestId = find; }
    expect(db.prepare("SELECT request_id, status FROM transfers WHERE invoice_no LIKE 'DH-0042%'").all()).toEqual([{ request_id: rid, status: "PAID" }]);
  });

  it("one left EXECUTING by a crash answers nothing_to_retry and asks the bank nothing", async () => {
    expect((await addContact(s1, POLDER, "+31 30 555 0188")).status).toBe(201);
    await later(1);
    await newSupplier(POLDER, "PP-0007", "NL02 ABNA 0123 4567 89", "ABNANL2A", "AP-0004");
    await confirmCallback(POLDER);
    const pb = await approvedPayment("AP-0004");
    await later(11);
    // The engine stopped right after the execution guard let it begin (a crash): the proposal stays EXECUTING.
    ledgers.get(A.id)!.prepare("UPDATE proposals SET status = 'EXECUTING' WHERE proposal_id = ? AND status = 'APPROVED'").run(pb);
    const r = await bankCalls(() => retry(pb));
    expect(r.out.status).toBe(409);
    expect(r.out.json.error).toBe(`${pb} is EXECUTING: there is nothing to try again; nothing was paid`);
    expect(r.calls).toBe(0);
  });

  it("a blocked approval that is a line of a signed batch, or held for its Pay step, is not run alone (as a restart's resume holds them)", async () => {
    // A fresh payment to a new supplier with no call-back yet: the guard refused it at its release, so it is blocked.
    await later(1);
    const out = await newSupplierPayment(KADE, "KK-0311", "NL36 INGB 0007 6543 21", "INGBNL2A", "AP-0005");
    expect(out.settled.error).toMatch(/call-back: .* has no call-back confirmed on a known contact/);
    const id = out.id;
    const db = ledgers.get(A.id)!;
    // Laid down in the ledger as a signed batch would (src/policy/cooldown.ts signedBatchOf), and as /try's approve marks one.
    db.prepare("INSERT INTO batch_lines (batch_id, proposal_id, position, terms_sha256) VALUES (?, ?, 1, ?)").run(paymentId, id, "0".repeat(64));
    const line = await bankCalls(() => retry(id));
    expect(line.out.status).toBe(409);
    expect(line.out.json.error).toBe(`${id} is a line of batch ${paymentId}: it runs with its batch; nothing was paid`);
    expect(line.calls).toBe(0);
    db.prepare("DELETE FROM batch_lines WHERE proposal_id = ?").run(id);
    db.exec("CREATE TABLE IF NOT EXISTS engine_held_for_pay (proposal_id TEXT PRIMARY KEY, at TEXT NOT NULL)");
    db.prepare("INSERT INTO engine_held_for_pay (proposal_id, at) VALUES (?, ?)").run(id, c.clock.now.toISOString());
    const held = await bankCalls(() => retry(id));
    expect(held.out.status).toBe(409);
    expect(held.out.json.error).toBe(`${id} is held for its Pay step: the one pay route runs it; nothing was paid`);
    expect(held.calls).toBe(0);
    db.prepare("DELETE FROM engine_held_for_pay WHERE proposal_id = ?").run(id);
    // Neither: it is run again, and the execution guard refuses it for its call-back before the bank is asked.
    const run = await bankCalls(() => retry(id));
    expect(run.out.json).toMatchObject({ status: "retried", settled: { error: expect.stringMatching(/call-back/) } });
    expect(run.calls).toBe(0);
  });
});

// 22 Dec 2026: a supplier with no phone number from before the change is held until an owner puts one they found on file.
describe("a phone number a person found themselves, for a supplier with none from before the change", () => {
  const body = { value: "+31 20 555 0133", where: "the company register" };
  const found = async (session: string, account: string, b: Record<string, unknown> = body, step = true) =>
    c.req("POST", `/v1/engine/callbacks/accounts/${account}/phone`, { key: session, ...(step ? { headers: await stepUpHeaders(c, session, A.ownerPasskey) } : {}), body: b });

  it("is refused for a key, a clerk, an owner without a fresh passkey, another company, and beside a known number; then it is the one to call", async () => {
    const kade = (await queue()).waiting.find((w) => w.vendor === "Kade Koffie B.V.")!;
    expect(kade).toMatchObject({ contact: null, no_contact: expect.stringMatching(/never from this invoice or its e-mail/) as unknown });
    expect((await found(A.key, kade.account_id, body, false)).status).toBe(403);
    expect((await found(clerk.session, kade.account_id, body, false)).status).toBe(403);
    expect((await found(s1, kade.account_id, body, false)).json.code).toBe("step_up_required");
    expect((await c.req("POST", `/v1/engine/callbacks/accounts/${kade.account_id}/phone`, { key: B.session, headers: await stepUpHeaders(c, B.session, B.ownerPasskey), body })).status).toBe(404);
    expect((await found(s1, kade.account_id, { value: body.value })).status).toBe(400);
    const duinzand = ledgers.get(A.id)!.prepare("SELECT cooling_id FROM payee_cooling WHERE vendor = 'Duinzand Handel B.V.'").get() as { cooling_id: string };
    const known = await found(s1, duinzand.cooling_id);
    expect([known.status, known.json.error]).toEqual([409, expect.stringMatching(/from before the change: call that one$/)]);
    // The bill, or its mail, is never the place; and a number the bill prints too is taken only when the owner says so again.
    expect((await found(s1, kade.account_id, { ...body, where: "the invoice" })).json.error).toMatch(/may be the fraudster's/);
    const bill = ledgers.get(A.id)!.prepare("SELECT id, doc_sha256 FROM ap_invoices WHERE vendor = 'Kade Koffie B.V.' ORDER BY id LIMIT 1").get() as { id: string; doc_sha256: string };
    notePrinted(ledgers.get(A.id)!, bill.doc_sha256, ["Call us: +31 20 555 0134"]);
    const theirs = { ...body, value: "+31 20 555 0134" };
    expect(await found(s1, kade.account_id, theirs)).toMatchObject({ status: 409, json: { code: "printed_on_bill", printed_on: bill.id } });
    expect((await queue()).waiting.find((w) => w.vendor === "Kade Koffie B.V.")).toMatchObject({ contact: null });
    expect(await found(s1, kade.account_id, { ...theirs, printed: true })).toMatchObject({ status: 201, json: { contact: { printed_on: bill.id } } });
    expect((await queue()).waiting.find((w) => w.vendor === "Kade Koffie B.V.")).toMatchObject({ contact: { value: theirs.value, printed_on: bill.id } });
    // Another one found later is the one to call.
    const ok = await found(s1, kade.account_id);
    expect(ok.status, JSON.stringify(ok.json)).toBe(201);
    expect((await queue()).waiting.find((w) => w.vendor === "Kade Koffie B.V.")).toMatchObject({ contact: { value: body.value }, no_contact: null });
    await confirmCallback("Kade Koffie B.V.");
  });

  it("a changed supplier whose own number is on the new bill too: asked twice, told to every owner, and confirmed by someone else than who put it there", async () => {
    await later(1);
    const db = ledgers.get(A.id)!, VENDOR = "Wissel Groep B.V.", IBAN = "NL69 INGB 0123 4567 89";
    const up = await c.req("POST", "/v1/engine/documents", { key: s1, body: { filename: "w.pdf", base64: Buffer.from(await pdfOf(`${invoice(VENDOR, "WG-0099", IBAN, "INGBNL2A")}\nOur bank account changed. Call +31 20 555 0144.`)).toString("base64") } });
    const bill = (up.json.invoice as { id: string }).id;
    db.prepare("INSERT INTO payee_cooling (cooling_id, vendor, beneficiary_id, account_sha256, account_last4, reason, source_proposal_id, started_at, hours, small_eur, micro_required, micro_status) VALUES ('C-0900', ?, 'ben_wissel', ?, '6789', 'account_change', 'P-0900', ?, 0, '0.00', 0, 'NONE')").run(VENDOR, ibanSha(IBAN), new Date(c.clock.now.getTime() + 1).toISOString());
    await later(1);
    const theirs = { value: "+31 20 555 0144", where: "an earlier paid invoice" };
    expect(await found(s1, "C-0900", theirs)).toMatchObject({ status: 409, json: { code: "printed_on_bill", printed_on: bill } });
    expect(await found(s1, "C-0900", { ...theirs, printed: true })).toMatchObject({ status: 201, json: { contact: { printed_on: bill, other_person: true } } });
    await later(1);
    const open = await c.req("POST", "/v1/engine/callbacks/open", { key: s1, body: { account: "C-0900" } });
    expect(open.json.task, JSON.stringify(open.json)).toMatchObject({ contact: { value: theirs.value, printed_on: bill, other_person: true } });
    const id = (open.json.task as { task_id: string }).task_id;
    const own = await statement(s1, id, "CONFIRMED_ON_KNOWN_CONTACT");
    expect([own.status, own.json.error]).toEqual([403, expect.stringMatching(/someone else/)]);
    const st = await statement(s2, id, "CONFIRMED_ON_KNOWN_CONTACT");
    const mine = await record(s1, id, { outcome: "CONFIRMED_ON_KNOWN_CONTACT", recorded_at: st.json.recorded_at, credential: sign(phone, st.json.challenge as string) });
    expect([mine.status, mine.json.error]).toEqual([403, expect.stringMatching(/someone else/)]);
    expect((await record(s2, id, { outcome: "CONFIRMED_ON_KNOWN_CONTACT", recorded_at: st.json.recorded_at, credential: sign(olgaKey, st.json.challenge as string) })).json).toMatchObject({ lifted: true });
  });

  it("an e-mail address gets no statement for a yes", async () => {
    await later(1);
    const r = await c.req("POST", "/v1/engine/supplier-contacts", { key: s1, headers: await stepUpHeaders(c, s1, A.ownerPasskey), body: { vendor: "Mail Alleen B.V.", kind: "email", value: "post@mailalleen.example", source: "contract" } });
    const k = (r.json.contact as { contact_id: string }).contact_id;
    const kade = ledgers.get(A.id)!.prepare("SELECT * FROM payee_cooling WHERE vendor = 'Kade Koffie B.V.'").get() as { account_sha256: string };
    ledgers.get(A.id)!.prepare("INSERT INTO callback_tasks (task_id, vendor, account_sha256, account_last4, change_ref, requested_at, contact_id, opened_by, opened_at, status) VALUES ('CB-0900', 'Mail Alleen B.V.', ?, '4321', 'N-0900', ?, ?, 'human', ?, 'OPEN')").run(kade.account_sha256, c.clock.now.toISOString(), k, c.clock.now.toISOString());
    const yes = await statement(s2, "CB-0900", "CONFIRMED_ON_KNOWN_CONTACT");
    expect([yes.status, yes.json.error]).toEqual([403, expect.stringMatching(/phone number/)]);
    expect((await statement(s2, "CB-0900", "DENIED_BY_SUPPLIER")).status).toBe(200);
  });
});

// Review of 5a5ae14d (item 5): a CONFIRMED call-back whose key was revoked since (its person erased) no longer stands; the
// account is listed as waiting again and a new task can be opened, rather than stuck behind a confirmation that is void.
describe("a confirmation that no longer verifies does not keep the account from a new call-back", () => {
  it("after Olga is erased, Zeeland's account waits again and a new task opens", async () => {
    const zeelandTask = (await queue()).done.find((d) => d.task_id === taskId);
    expect(zeelandTask).toMatchObject({ status: "CONFIRMED" });
    expect((await queue()).waiting.find((w) => w.vendor === ZEELAND)).toBeUndefined();
    const erased = await c.req("POST", `/v1/users/${olga.id}/erase`, { key: s1, headers: await stepUpHeaders(c, s1, A.ownerPasskey) });
    expect(erased.status, JSON.stringify(erased.json)).toBe(200);
    const w = (await queue()).waiting.find((x) => x.vendor === ZEELAND);
    expect(w).toMatchObject({ account_id: "C-0001", contact: expect.objectContaining({ contact_id: "K-0001" }), denied: null });
    const open = await c.req("POST", "/v1/engine/callbacks/open", { key: s1, body: { account: "C-0001" } });
    expect(open.status, JSON.stringify(open.json)).toBe(201);
    expect(open.json.task).toMatchObject({ status: "OPEN", vendor: ZEELAND });
  });
});

describe("the console's Call-backs page (cloud/src/console.ts callbacksView)", () => {
  const html = consolePage("n0nce", { origin: ORIGIN, rpId: RP, mailDomain: "in.purser.test", engine: true });
  const view = html.slice(html.indexOf("async function callbacksView("), html.indexOf("// --- Books"));

  it("is a page of the engine's console, one link away from Invoices, for who works call-backs", () => {
    expect(view.length).toBeGreaterThan(1000);
    expect(html).toContain("'/callbacks':callbacksView");
    expect(html).toContain("a.href='#/callbacks'");
    expect(html).toContain("const CB_WORK=['ap','approve','admin'];");
    for (const k of ["cs.cb.title", "cs.cb.record", "cs.cb.lede", ...CALLBACK_OUTCOMES.map((o) => `cs.cb.o.${o}`)]) expect(html, k).toContain(`"${k}":`);
  });

  it("records with Face ID over the statement's own challenge, with the person's own keys, and sends a fixed code, never text", () => {
    expect(view).toContain("engineCall('/v1/engine/callbacks/'+encodeURIComponent(k.task_id)+'/statement?outcome='+encodeURIComponent(pick.value))");
    expect(view).toContain("await passkeyFor(st)");
    expect(html).toContain("const passkeyFor=(st)=>navigator.credentials.get({publicKey:{challenge:fromB64u(st.challenge),rpId:CFG.rpId,allowCredentials:(st.allow||[]).map((id)=>({type:'public-key',id:fromB64u(id)})),userVerification:'required'");
    expect(view).toContain("body:{outcome:st.outcome,recorded_at:st.recorded_at,credential:signedOf(c)}");
    // The outcomes are radio buttons of the fixed codes the engine lists; no text box goes with an outcome.
    expect(view).toContain("for(const code of k.outcomes)");
    expect(view).not.toMatch(/textarea|innerHTML/);
    // The contact to call is written as text (and a tel: link of its digits only).
    expect(html).toContain("a.href='tel:'+String(c.value).replace(/[^+0-9]/g,'')");
  });
});
