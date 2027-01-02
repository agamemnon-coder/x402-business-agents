// The tenant-isolation matrix (P10-010, invariant 4), generated from the router itself: cloud/src/app.ts ROUTES is the
// table the Worker dispatches on, and this test walks every route in it that a company's caller can reach (all but the
// platform operator's), with every credential company A has: a full API key, and a signed-in person in each role (owner,
// cfo, accountant, viewer, clerk), each with a fresh passkey assertion so the step-up routes run their handler too. Every
// path parameter names company B's own object (its invoice, key, person, mail, staged export, passkey, session, pending
// change, recovery request, alert target, engine proposal). For each call: nothing of B is in the answer, and after the
// whole walk B's rows and B's engine are exactly as they were.
//
// A new route is in the walk the moment it is in ROUTES. A new path parameter this test does not know how to fill with
// one of B's objects fails it ("no B object for {x}"): whoever adds the route says which of B's objects it would name.
// Beside the walk: the staged export (A's manifest and every part hold nothing of B), backup and restore (an export
// whose rows are relabelled with B's tenant id still lands only in the company it is imported into) and owner recovery
// (B's open recovery request is neither listed nor cancellable from A).
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ROUTES } from "../cloud/src/app.js";
import { importTenant } from "../cloud/src/restore.js";
import { ROLES } from "../cloud/src/auth.js";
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
import { addPerson, cloudAssertion, stepUpHeaders, testCloud, twoRecoveryAdmins, type TestCloud, type TestTenant } from "./support/cloud.js";

const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
const NOW = new Date("2026-11-08T12:00:00Z");
/** A word only company B's books hold: its ledger entry's description. */
const B_LEDGER = "BRAVO-ONLY-LEDGER-7Q";

let c: TestCloud;
let dir: string;
let A: TestTenant;
let B: TestTenant;
let b: Record<string, string>;
let bSnapshot: string;
let bEngine: string;
/** Everything A may call with: a label and its request options. */
let creds: { label: string; key: string; headers: Record<string, string> }[] = [];
/** Each company's engine ledger, as the Node engine opens it. */
const ledgers = new Map<string, DB>();
/** Bergtex's bill re-issued under another company's name and account: in B's engine, a possible copy of B's bill. */
const CLONE = EN.replace("Bergtex Textil GmbH\nTextilweg 4, 72760 Reutlingen\nVAT ID: DE123456789", "Weber Textilhandel GmbH\nMarktplatz 1, 10115 Berlin").replace("IBAN: DE89 3704 0044 0532 0130 00\nBIC: COBADEFFXXX", "IBAN: DE02 1203 0000 0000 2020 51\nBIC: BYLADEM1001");

async function company(text: string, key: string, sub: string, ledgerWords: string) {
  const db = openDb(":memory:");
  const awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  await ingestDocument(db, { dir: join(dir, sub), reader: parserOnly, now: () => NOW }, { bytes: await pdfOf(text), filename: `${sub}.pdf`, source: "upload" });
  postEntry(db, { date: "2026-11-01", description: ledgerWords, created_by: "t", lines: [{ account: "1200", debit: 500, currency: "EUR" }, { account: "4000", credit: 500, currency: "EUR" }] }, NOW);
  await pushToCloud(db, { url: "https://cloud.test", key, fetch: c.fetch }, NOW);
}

const TABLES = ["invoices", "vendors", "payments", "documents", "ledger_entries", "audit_rows", "users", "api_keys", "inbound_mail", "credentials", "exports", "alert_targets", "pending_changes", "recovery_requests", "sessions"];
const snapshot = async (tenantId: string) => {
  const out: Record<string, unknown> = {};
  for (const t of TABLES) out[t] = await c.env.sql.all(`SELECT * FROM ${t} WHERE tenant_id = ? ORDER BY 1, 2`, [tenantId]).catch(() => "no table");
  return JSON.stringify(out);
};
const engineSnapshot = async () => JSON.stringify([(await c.req("GET", "/v1/engine/invoices", { key: B.key })).json, (await c.req("GET", "/v1/engine/events?limit=200", { key: B.key })).json]);

/**
 * B's object for each path parameter. {id} by the collection it is in; the others by their name. A route with a
 * parameter that is in neither fails the walk: say here which of B's objects it names.
 */
function bValue(path: string, param: string): string | null {
  if (param === "id") {
    const ID_BY_PREFIX: [string, string][] = [
      ["/v1/engine/passkey/pq/recovery/", "R-00000000000000b0"],
      // A lost laptop's re-enrolment (P07-020): an id of its form; B's engine holds none, so it answers like a missing one.
      ["/v1/engine/notary/devices/reenrolments/", "rbravoBRAVObravoBRAVObr"], ["/v1/engine/proposals/", b.proposal!], ["/v1/engine/invoices/", b.engineInvoice!],
      // Round 7: asking the payee's bank again names B's payee (its engine's beneficiary on file).
      ["/v1/engine/payees/", b.payee!],
      // A supplier's contact person (governance, 22 Dec 2026): an id of B's form (another company's real one: test/governance-contact-person.test.ts).
      ["/v1/engine/supplier-contacts/", "K-bravo-0001"],
      // A call about a held bill (24 Dec 2026) names the bill: B's engine invoice.
      ["/v1/engine/bill-calls/", b.engineInvoice!],
      // A file the scan stopped (25 Dec 2026): an id of its form (another company's real one: test/stopped-files.test.ts).
      ["/v1/engine/stopped-files/", "Q-bravoBRAVObravoBRAVObr"],
      // A question for a key (1 Jan 2027): an id, and an address, of its form (another company's real ones: test/ask-key.test.ts).
      ["/v1/its-me/", "bravoBRAVObravoBRAVObr"],
      // A data breach in B's own record (24 Dec 2026): an id of its form (another company's real one: test/cloud-incidents.test.ts).
      ["/v1/incidents/", "inc_bravo0001"],
      // Governance, 24 Dec 2026: B's own setting that waits a day, and B's file with all proof of a month, in the making.
      ["/v1/waiting/", b.waiting!], ["/v1/records/proof/", b.proof!],
      // A difference with the bank (26 Dec 2026): an id of its form (another company's real one: test/cloud-recon-exceptions.test.ts).
      ["/v1/engine/reconciliation/", "rx_00000000000000b0"],
      ["/v1/engine/callbacks/", "CB-bravo-0001"], ["/v1/invoices/", b.invoice!], ["/v1/statements/", b.engineInvoice!], ["/v1/books/invoices/", b.invoice!], ["/v1/keys/", b.key!],
      ["/v1/users/", B.owner], ["/v1/mail/", b.mail!], ["/v1/export/staged/", b.staged!], ["/v1/export/download/", b.staged!], ["/v1/sessions/", b.session!], ["/v1/changes/", b.change!],
      ["/v1/alerts/targets/", b.target!], ["/v1/alerts/pending/", `alert.${b.target!}`], ["/v1/transactions/", b.invoice!],
      // A payment's dispute evidence names B's engine proposal.
      ["/v1/payments/", b.proposal!],
      // A data breach case: B was shown none here (one that B was shown: test/breach-desk.test.ts).
      ["/v1/incident/", "BR-2026-001"],
      // Objects B holds none of here: an id of B's form, which must answer like a missing one.
      ["/v1/cards/actions/", "ca_bravo_0001"], ["/v1/security/guard/", "g_bravo_0001"], ["/v1/claude/connectors/", "cc_bravo_0001"],
      // An agent's id names one of the caller's own agents (payer, sourcing…), never another company's.
      ["/v1/agents/", "payer"],
      // 12 Dec 2026: the hands-on demo's agent asks (cloud/src/try/agentsDemo.ts); B holds none: an id of their form.
      ["/v1/try/agents/asks/", `ask_${"b".repeat(32)}`],
      // 13 Dec 2026, Headless Purser (cloud/src/headless/): B holds none of these; an id of their form answers like a missing one.
      ["/v1/headless/asks/", `hk_${"b".repeat(32)}`], ["/v1/headless/channels/", `hl_${"b".repeat(24)}`], ["/v1/headless/email-senders/", `he_${"b".repeat(24)}`],
      ["/v1/headless/delegations/", `dg_${"b".repeat(32)}`], ["/v1/headless/auditor-links/", `al_${"b".repeat(24)}`], ["/v1/headless/push/subscriptions/", `ps_${"b".repeat(32)}`],
    ];
    return ID_BY_PREFIX.find(([p]) => path.startsWith(p))?.[1] ?? null;
  }
  const BY_NAME: Record<string, string> = {
    credential: b.credential!, line: b.proposal!, request: b.recovery!, sha256: b.sha256!, device: "bravo-laptop", product: "slack", provider: "airwallex",
    // An approval log's blinded id, of its form: what it answers names no company (test/cloud-approval-log.test.ts).
    log: "b1".repeat(16),
    // An ended pilot's deletion receipt: one of its form; B is no pilot and has none.
    receipt: "rbravoBRAVObravoBRAVObravoBRAVO00",
    format: "xero", kind: "bills", name: "trial", view: "accounts", key: "bravo", seed: "bravo", part: "manifest", link: "bravo",
    // A file for the bookkeeping package (30 Dec 2026) has a number per company (another company's real one: test/book-files.test.ts).
    n: "4711",
    // A month's kept report (governance, 22 Dec 2026): a month B has one of, naming B's supplier (beforeAll).
    month: "2026-11",
    // A public Know Your Agent lookup names the company by its address: B's.
    company: "bravo",
    // An auditor's link names a company, its link and an HMAC: one of B's form, which must answer like a missing one.
    token: `t_bravoBRAVO00.al_${"b".repeat(24)}.${"B".repeat(43)}`,
  };
  return Object.hasOwn(BY_NAME, param) ? BY_NAME[param]! : null;
}

/** The routes the walk calls last: each ends or narrows the caller's own session or company. */
const LAST = new Set(["POST /v1/auth/logout", "POST /v1/close", "POST /v1/offboarding", "POST /v1/engine/emergency-stop", "POST /v1/engine/payment-stop"]);
const walked = () => ROUTES.filter((r) => r.need !== "platform");

beforeAll(async () => {
  // Many refusals from one address in a minute are the point here: the failed-auth limit is lifted for the walk.
  c = testCloud({ engine: true, rate: { perMinute: 1_000_000, signInPerMinute: 1_000_000, failedAuthPerMinute: 1_000_000 }, onLedger: (t, db) => { ledgers.set(t, db); } });
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "cloud-tenm-"));
  A = await c.tenant("alpha");
  B = await c.tenant("bravo");
  await company(EN, A.key, "a", "alpha sale");
  await company(NL, B.key, "b", B_LEDGER);
  await c.env.sql.run("UPDATE invoices SET id = 'AP-BRAVO-1' WHERE tenant_id = ?", [B.id]);
  const bKey = (await c.req("POST", "/v1/keys", { key: B.session, body: { name: "bravo reader", scopes: ["read"] } })).json.id as string;
  await c.env.sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status) VALUES (?, 'm_bravo', 't/x/mail/y.eml', 'aa', 1, ?, 'queued')", [B.id, NOW.toISOString()]);
  // A month's kept report of B's: were A shown it, B's id and supplier in it are a leak.
  // The list makes the table (monthlyDigest.ts), so the owner's own read comes first.
  await c.req("GET", "/v1/records/digests", { key: B.session });
  await c.env.sql.run("INSERT INTO monthly_digests (tenant_id, month, made_at, digest_json, sha256) VALUES (?, '2026-11', ?, ?, 'aa')", [B.id, NOW.toISOString(), JSON.stringify({ company: B.id, paid: [{ payee: "Zeeland" }] })]);
  // B's engine: an invoice of its own (Bergtex's: A's engine holds none) and its payment filed for approval.
  const up = await c.req("POST", "/v1/engine/documents", { key: B.key, body: { filename: "b-engine.pdf", base64: (await pdfOf(EN)).toString("base64") } });
  const engineInvoice = (up.json.invoice as { id: string }).id;
  const filed = await c.req("POST", `/v1/engine/invoices/${engineInvoice}/pay`, { key: B.key });
  if (filed.status !== 200) throw new Error(`B's engine: ${JSON.stringify(filed.json)}`);
  // Round 7: a copy of B's bill arrives in B's engine, so B's filed payment is held as a possible clone.
  const cloneUp = await c.req("POST", "/v1/engine/documents", { key: B.key, body: { filename: "b-clone.pdf", base64: (await pdfOf(CLONE)).toString("base64") } });
  const engineClone = (cloneUp.json.invoice as { id: string }).id;
  const payee = (ledgers.get(B.id)!.prepare("SELECT beneficiary_id FROM beneficiaries WHERE name = 'Bergtex Textil GmbH' AND status = 'ACTIVE'").get() as { beneficiary_id: string }).beneficiary_id;
  // B's staged export, alert target, pending change (a key proposes a key), a session's id, a document and a recovery.
  const staged = await c.req("POST", "/v1/export/staged", { key: B.key });
  if (staged.status >= 300) throw new Error(`B's staged export: ${JSON.stringify(staged.json)}`);
  const bUp = await stepUpHeaders(c, B.session, B.ownerPasskey);
  const target = await c.req("POST", "/v1/alerts/targets", { key: B.session, headers: bUp, body: { channel: "email", target: "ops@bravo.example" } });
  if (target.status >= 300) throw new Error(`B's alert target: ${JSON.stringify(target.json)}`);
  const change = await c.req("POST", "/v1/keys", { key: B.key, body: { name: "bravo proposed", scopes: ["read"] } });
  if (change.status !== 202) throw new Error(`B's pending change: ${change.status} ${JSON.stringify(change.json)}`);
  await addPerson(c, "bravo", B.session, "owner", "Bravo second"); // with one owner alone nothing waits
  const waits = await c.req("POST", "/v1/security/settings", { key: B.session, headers: bUp, body: { step_up: false } });
  if (waits.status !== 202) throw new Error(`B's waiting change: ${waits.status} ${JSON.stringify(waits.json)}`);
  const proof = await c.req("POST", "/v1/records/proof", { key: B.session, headers: bUp, body: { period: NOW.toISOString().slice(0, 7) } });
  if (proof.status !== 201) throw new Error(`B's proof of a period: ${proof.status} ${JSON.stringify(proof.json)}`);
  const sessions = (await c.req("GET", "/v1/sessions", { key: B.session })).json as { items?: { id: string }[]; sessions?: { id: string }[] };
  const doc = await c.env.sql.first<{ sha256: string }>("SELECT sha256 FROM documents WHERE tenant_id = ?", [B.id]);
  const admins = await twoRecoveryAdmins(c);
  const asked = await c.req("POST", `/v1/admin/tenants/${B.id}/recovery`, { key: admins.first, body: { owner_id: B.owner, check: "video_call" } });
  if (asked.status !== 202) throw new Error(`B's recovery request: ${JSON.stringify(asked.json)}`);
  b = {
    invoice: "AP-BRAVO-1", key: bKey, mail: "m_bravo", engineInvoice, engineClone, payee, proposal: (filed.json.proposal as { id: string }).id,
    staged: String((staged.json as { id?: string; export?: { id: string } }).id ?? (staged.json as { export?: { id: string } }).export?.id),
    target: String((target.json as { id?: string; target?: { id: string } }).id ?? (target.json as { target?: { id: string } }).target?.id),
    change: (change.json.change as { id: string }).id, waiting: (waits.json.waiting as { id: string }).id, proof: proof.json.id as string,
    session: String((sessions.items ?? sessions.sessions ?? [])[0]?.id),
    sha256: doc!.sha256, credential: B.ownerPasskey.credential_id,
    recovery: asked.json.request_id as string,
  };
  // A's credentials: its full key, and a person in every role, each with a fresh passkey assertion.
  creds = [{ label: "A's full key", key: A.key, headers: {} }, { label: "A's owner", key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey) }];
  for (const role of ROLES.filter((r) => r !== "owner")) {
    const p = await addPerson(c, "alpha", A.session, role, `Alpha ${role}`);
    creds.push({ label: `A's ${role}`, key: p.session, headers: await stepUpHeaders(c, p.session, p.passkey) });
  }
  bSnapshot = await snapshot(B.id);
  bEngine = await engineSnapshot();
}, 120_000);
afterAll(() => { c?.close(); rmSync(dir, { recursive: true, force: true }); });

describe("round 7's routes that end a hold: A's owner, with a correctly bound passkey confirmation, against B's objects", () => {
  /** A's owner's passkey over one action's one-time challenge, bound to A's company and the target named. */
  const bound = async (b0: { action: string; target: string; text: string; other?: string }) => {
    const r = await c.req("POST", "/v1/engine/hold-actions/challenge", { key: A.session, body: b0 });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return { challenge_id: r.json.challenge_id as string, credential_id: A.ownerPasskey.credential_id, assertion: cloudAssertion(A.ownerPasskey, holdChallengeOf(r.json.statement_sha256 as string, r.json.nonce as string)) };
  };
  const bHold = () => (ledgers.get(B.id)!.prepare("SELECT hold_id, invoice_id, other_invoice_id, released_at FROM ap_clone_holds ORDER BY hold_id").all());
  const bState = () => JSON.stringify([bHold(), ledgers.get(B.id)!.prepare("SELECT id, status, findings_json FROM ap_invoices ORDER BY id").all(), ledgers.get(B.id)!.prepare("SELECT proposal_id, status FROM proposals ORDER BY proposal_id").all(), ledgers.get(B.id)!.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'vop_checks'").get()]);
  const nothingOfB = (json: unknown) => { const t = JSON.stringify(json); for (const m of [B.id, "Bergtex", "Weber", "ZV-4471", "BTX-2026-21"]) expect(t, m).not.toContain(m); };

  it("B's filed payment is held as a possible copy (before the walk)", () => {
    expect(bHold()).toEqual([expect.objectContaining({ invoice_id: b.engineInvoice, other_invoice_id: b.engineClone, released_at: null })]);
  });

  it("rejecting B's copy, releasing B's pair and asking B's payee's bank are refused; nothing of B is answered; B's hold and state are unchanged", async () => {
    const before = bState();
    const reject = await c.req("POST", `/v1/engine/invoices/${b.engineClone!}/rejection`, { key: A.session, body: { reason: "a copy under another name", ...(await bound({ action: "reject", target: b.engineClone!, text: "a copy under another name" })) } });
    expect(reject.status, JSON.stringify(reject.json)).toBe(409);
    nothingOfB(reject.json);
    const release = await c.req("POST", `/v1/engine/invoices/${b.engineInvoice!}/release-copy`, { key: A.session, body: { other: b.engineClone!, note: "called both suppliers on our contract numbers", ...(await bound({ action: "release_copy", target: b.engineInvoice!, other: b.engineClone!, text: "called both suppliers on our contract numbers" })) } });
    expect(release.status, JSON.stringify(release.json)).toBe(409);
    nothingOfB(release.json);
    const ask = await c.req("POST", `/v1/engine/payees/${b.payee!}/ask-bank`, { key: A.session, body: { iban: "DE89 3704 0044 0532 0130 00", ...(await bound({ action: "ask_bank", target: b.payee!, text: "DE89 3704 0044 0532 0130 00" })) } });
    expect(ask.status, JSON.stringify(ask.json)).toBe(409);
    nothingOfB(ask.json);
    expect(bState()).toBe(before);
    expect(bHold()).toEqual([expect.objectContaining({ invoice_id: b.engineInvoice, other_invoice_id: b.engineClone, released_at: null })]);
    // B's own engine still reads its held payment, with the match where B's CFO signs.
    const view = await c.req("GET", `/v1/engine/proposals/${b.proposal!}`, { key: B.key });
    expect(JSON.stringify(view.json)).toContain("Another invoice has the same number and total. Check both before you sign.");
  });
});

describe("the isolation matrix: every route of the router, every role, B's objects in every parameter", () => {
  it("has B's objects to name and a credential for every role", () => {
    for (const [k, v] of Object.entries(b)) expect(v, k).toMatch(/^[A-Za-z0-9_.:-]{4,}$/);
    expect(creds.map((x) => x.label)).toEqual(["A's full key", "A's owner", ...ROLES.filter((r) => r !== "owner").map((r) => `A's ${r}`)]);
  });

  it("fills every path parameter of every route with one of B's objects (a new parameter fails here)", () => {
    const missing: string[] = [];
    for (const r of walked()) for (const m of r.path.matchAll(/\{(\w+)\}/g)) if (bValue(r.path, m[1]!) === null) missing.push(`${r.method} ${r.path}: no B object for {${m[1]!}}`);
    expect(missing).toEqual([]);
  });

  it("answers nothing of B to any of A's credentials on any route, and changes nothing of B", async () => {
    // B's tenant id, its supplier's name and invoice number, its ledger's words, its passkey, export, document and engine
    // proposal (by the engine snapshot: its P-… id is per company, as A's own runner numbers its proposals). (The engine's fixed samples and default suppliers name Zeeland and Bergtex for every company: they are
    // not B's, and /v1/engine/samples is checked for B's ids only.)
    const markers = [B.id, "Zeeland", "ZV-4471", B_LEDGER, b.credential!, b.staged!, b.sha256!, b.change!, b.target!, b.session!, b.recovery!];
    const fixtures = new Set(["GET /v1/engine/samples"]);
    const bDocs = new Set((await c.env.sql.all<{ sha256: string }>("SELECT sha256 FROM documents WHERE tenant_id = ?", [B.id])).map((d) => d.sha256));
    expect(bDocs.size).toBeGreaterThan(0);
    const reached: Record<string, number> = {};
    const leaks: string[] = [];
    const call = async (cred: (typeof creds)[number], r: (typeof ROUTES)[number]) => {
      const path = r.path.replace(/\{(\w+)\}/g, (_m, p: string) => encodeURIComponent(bValue(r.path, p)!));
      const res = await c.req(r.method, path, { key: cred.key, headers: cred.headers, ...(r.method === "POST" ? { body: {} } : {}) });
      const bytes = Buffer.from(await res.res.arrayBuffer());
      const text = bytes.toString("utf8");
      // A file (a PDF, a CSV) is B's when its bytes are one of B's documents, whatever words it shows.
      if (bDocs.has(createHash("sha256").update(bytes).digest("hex"))) leaks.push(`${cred.label} ${r.method} ${path} → ${res.status} is B's document`);
      // A marker the caller itself put in the path (B's id asked for) may be echoed in a refusal: not a leak.
      for (const m of fixtures.has(`${r.method} ${r.path}`) ? markers.filter((x) => x !== "Zeeland" && x !== "ZV-4471") : markers) if (!path.includes(m) && text.includes(m)) leaks.push(`${cred.label} ${r.method} ${path} → ${res.status} carries ${m}`);
      if (res.status < 300) reached[cred.label] = (reached[cred.label] ?? 0) + 1;
    };
    // Every route but those that end the caller's own session or company, with every credential; then, each credential
    // still alive (a dead session would make the walk a wall of 401s), the ones that end it, the full key's last.
    for (const cred of creds) for (const r of walked().filter((x) => !LAST.has(`${x.method} ${x.path}`))) await call(cred, r);
    for (const cred of creds) expect((await c.req("GET", "/v1/me", { key: cred.key })).status, `${cred.label} still signed in after the walk`).toBe(200);
    for (const cred of [...creds].reverse()) for (const r of walked().filter((x) => LAST.has(`${x.method} ${x.path}`))) await call(cred, r);
    expect(leaks).toEqual([]);
    // The walk is not a wall of 401s: each credential's routes ran their handlers (a 2xx on many of them).
    for (const cred of creds) expect(reached[cred.label] ?? 0, cred.label).toBeGreaterThan(cred.label.endsWith("key") ? 60 : 40);
    expect(await snapshot(B.id)).toBe(bSnapshot);
    expect(await engineSnapshot()).toBe(bEngine);
    // B's own credentials still read B's objects: the probes above refused A, not everyone.
    expect((await c.req("GET", `/v1/invoices/${b.invoice!}`, { key: B.key })).status).toBe(200);
    expect((await c.req("GET", `/v1/engine/proposals/${b.proposal!}`, { key: B.key })).json.proposal).toMatchObject({ id: b.proposal, status: "PENDING_APPROVAL" });
  }, 600_000);
});

describe("export, backup and recovery paths", () => {
  it("A's staged export, manifest and every part, holds nothing of B", async () => {
    const fresh = await c.tenant("alpha-export");
    await company(EN, fresh.key, "ae", "alpha export sale");
    const s = await c.req("POST", "/v1/export/staged", { key: fresh.key });
    expect(s.status).toBeLessThan(300);
    const link = (s.json.manifest_url ?? (s.json as { manifest_link?: { url: string } }).manifest_link?.url) as string;
    expect(typeof link).toBe("string");
    const manifest = await c.req("GET", link.replace(/^https:\/\/cloud\.test/, ""));
    expect(manifest.status).toBe(200);
    const parts = (manifest.json.parts ?? []) as { url?: string; link?: string }[];
    expect(parts.length).toBeGreaterThan(0);
    let all = JSON.stringify(manifest.json);
    for (const p of parts) {
      const u = (p.url ?? p.link)!;
      const got = await c.req("GET", u.replace(/^https:\/\/cloud\.test/, ""));
      expect(got.status, u).toBe(200);
      all += await got.res.text();
    }
    for (const m of [B.id, "Zeeland", B_LEDGER]) expect(all).not.toContain(m);
    expect(all).toContain(fresh.id);
    // B's staged export is not A's to read: by id with A's key, or by its download path without B's signed link.
    expect([403, 404]).toContain((await c.req("GET", `/v1/export/staged/${b.staged!}`, { key: fresh.key })).status);
    expect([401, 403, 404]).toContain((await c.req("GET", `/v1/export/download/${b.staged!}/manifest`)).status);
  });

  it("a restore lands only in the company it is imported into, even when the backup's rows name another company", async () => {
    const before = await snapshot(B.id);
    const src = await c.tenant("alpha-backup");
    await company(EN, src.key, "ab", "alpha backup sale");
    const data = (await c.req("GET", "/v1/export", { key: src.key })).json as Record<string, unknown>;
    const docs: Record<string, Uint8Array> = {};
    for (const d of data.documents_to_fetch as { sha256: string; path: string }[]) docs[d.sha256] = new Uint8Array(await (await c.req("GET", d.path, { key: src.key })).res.arrayBuffer());
    // The backup is edited to say every row is B's, and every stored object B's place: the restore ignores both.
    const forged = JSON.parse(JSON.stringify(data).split(src.id).join(B.id)) as Record<string, unknown>;
    const into = await c.tenant("alpha-restored");
    const r = await importTenant(c.env.sql, c.env.blobs, forged, docs, { tenantId: into.id, now: NOW });
    expect(r.rows).toBeGreaterThan(5);
    expect(await snapshot(B.id)).toBe(before);
    const landed = await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM invoices WHERE tenant_id = ?", [into.id]);
    expect(landed!.n).toBeGreaterThan(0);
    const blobKeys = await c.env.sql.all<{ blob_key: string }>("SELECT blob_key FROM documents WHERE tenant_id = ?", [into.id]);
    for (const k of blobKeys) expect(k.blob_key).not.toContain(B.id);
  });

  it("B's open owner recovery is neither listed for A nor cancellable by A", async () => {
    // A company of A's side that the walk above did not close.
    const a2 = await c.tenant("alpha-rec");
    const mine = await c.req("GET", "/v1/recovery", { key: a2.session });
    expect(mine.status).toBe(200);
    expect(JSON.stringify(mine.json)).not.toContain(b.recovery!);
    const up = await stepUpHeaders(c, a2.session, a2.ownerPasskey);
    const cancel = await c.req("POST", `/v1/recovery/${b.recovery!}/cancel`, { key: a2.session, headers: up, body: {} });
    expect([403, 404, 409]).toContain(cancel.status);
    const still = await c.env.sql.first<{ tenant_id: string; approved_by: string | null }>("SELECT tenant_id, approved_by FROM recovery_requests WHERE id = ?", [b.recovery!]);
    expect(still).toEqual({ tenant_id: B.id, approved_by: null });
    // B's own owner still sees it.
    expect(JSON.stringify((await c.req("GET", "/v1/recovery", { key: B.session })).json)).toContain(b.recovery!);
  });
});
