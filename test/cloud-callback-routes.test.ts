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
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CALLBACK_CONTACT_SOURCES, CALLBACK_OUTCOME_CODES } from "../cloud/src/engine/routes.js";
import { ASSERTION_ROUTES, SESSION_ONLY_ROUTES } from "../cloud/src/stepUp.js";
import { sessionToken } from "../cloud/src/auth.js";
import { consolePage } from "../cloud/src/console.js";
import type { DB } from "../src/db/open.js";
import { CALLBACK_OUTCOMES, CALLBACK_TAG, CONTACT_SOURCES, callbackChallenge } from "../src/policy/callbackVerify.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { pdfOf } from "./fakes/pdf.js";
import { addPerson, ORIGIN, RP, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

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

/** Time moves on (the engine's clock and Date alike); the sessions (15 minutes) are signed in again. */
async function later(min: number): Promise<void> {
  c.clock.now = new Date(c.clock.now.getTime() + min * 60_000);
  vi.setSystemTime(c.clock.now);
  s1 = await signIn(c, "northwind", A.ownerPasskey);
  s2 = await signIn(c, "northwind", olga.passkey);
  clerk.session = await signIn(c, "northwind", clerk.passkey);
  viewer = await sessionToken(c.env.sessionSecret, { tenantId: A.id, userId: viewerId, role: "viewer", gen: 0 }, c.clock.now);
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
async function newSupplierPayment(vendor: string, no: string, iban: string, bic: string, apId: string): Promise<{ id: string; settled: { error: string | null; transfer_status: string | null } }> {
  const up = await c.req("POST", "/v1/engine/documents", { key: s1, body: { filename: `${no}.pdf`, base64: Buffer.from(await pdfOf(invoice(vendor, no, iban, bic))).toString("base64") } });
  expect(up.json.invoice, JSON.stringify(up.json)).toMatchObject({ id: apId, status: "needs_vendor" });
  const sup = await c.req("POST", `/v1/engine/invoices/${apId}/supplier`, { key: s1, body: { how: "Called the finance desk on the number in our 2025 framework contract", street: "Havenweg 1", city: "Vlissingen", postcode: "4381 AA" } });
  expect(sup.status, JSON.stringify(sup.json)).toBe(201);
  const add = sup.json.proposal as { id: string; terms_sha256: string; challenge: string };
  expect((await c.req("POST", `/v1/engine/proposals/${add.id}/approve`, { key: s1, body: { terms_sha256: add.terms_sha256, credential: sign(phone, add.challenge) } })).json.status).toBe("cosigned");
  expect((await c.req("POST", `/v1/engine/proposals/${add.id}/approve`, { key: s2, body: { terms_sha256: add.terms_sha256, credential: sign(olgaKey, add.challenge) } })).json.status).toBe("approved");
  const pay = await c.req("POST", `/v1/engine/invoices/${apId}/pay`, { key: s1 });
  expect(pay.status, JSON.stringify(pay.json)).toBe(200);
  const p = pay.json.proposal as { id: string; kind: string; terms_sha256: string; challenge: string };
  expect(p.kind).toBe("supplier_payment");
  const ok = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: s2, body: { terms_sha256: p.terms_sha256, credential: sign(olgaKey, p.challenge) } });
  expect(ok.json).toMatchObject({ status: "approved", cooldown_until: expect.any(String) });
  await later(11);
  const rel = await c.req("POST", `/v1/engine/proposals/${p.id}/release`, { key: s1 });
  expect(rel.status, JSON.stringify(rel.json)).toBe(200);
  return { id: p.id, settled: rel.json.settled as { error: string | null; transfer_status: string | null } };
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
  // Olga's key, vouched for by the first, cools off 72 hours before it approves or records anything.
  await later(73 * 60);
});
afterAll(() => { c.close(); vi.useRealTimers(); });

describe("the routes' fixed lists are the library's", () => {
  it("the contact sources and outcome codes are the library's own; adding a contact is a signed-in owner's, with a fresh assertion", () => {
    expect([...CALLBACK_CONTACT_SOURCES]).toEqual([...CONTACT_SOURCES]);
    expect([...CALLBACK_OUTCOME_CODES]).toEqual([...CALLBACK_OUTCOMES]);
    expect(ASSERTION_ROUTES.has("POST /v1/engine/supplier-contacts") && SESSION_ONLY_ROUTES.has("POST /v1/engine/supplier-contacts")).toBe(true);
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
    expect(told[0]!.payload_json).not.toContain("555");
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
    const cross = await record(B.session, taskId, { outcome: "CONFIRMED_ON_KNOWN_CONTACT", recorded_at: own.json.recorded_at, credential: sign(olgaKey, own.json.challenge as string) });
    expect(cross.status).toBe(404);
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
    expect(JSON.stringify(s)).not.toContain("555");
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
    expect(view).toContain("navigator.credentials.get({publicKey:{challenge:fromB64u(st.challenge),rpId:CFG.rpId,allowCredentials:(st.allow||[]).map((id)=>({type:'public-key',id:fromB64u(id)})),userVerification:'required'");
    expect(view).toContain("body:{outcome:st.outcome,recorded_at:st.recorded_at,credential:signedOf(c)}");
    // The outcomes are radio buttons of the fixed codes the engine lists; no text box goes with an outcome.
    expect(view).toContain("for(const code of q.outcomes)");
    expect(view).not.toMatch(/textarea|innerHTML/);
    // The contact to call is written as text (and a tel: link of its digits only).
    expect(html).toContain("a.href='tel:'+String(c.value).replace(/[^+0-9]/g,'')");
  });
});
