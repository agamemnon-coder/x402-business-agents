// Sentinel Guard's "freeze this payee" stops the money (22 Dec 2026; cloud/src/guard.ts freezePayee, src/engine/host.ts
// guardFreeze, src/policy/guardHold.ts frozenPayee). Before, the freeze was a row the Cloud's gate compared with whole
// facts ("Bergtex Textil GmbH, account ending 3000"), so it matched no real payment, and the engine never heard of it.
// Refusals first, each through the real routes with what the engine really says of a payment: signing a single payment,
// a batch with one frozen line and a file for the company's own bank; and no transfer when the freeze comes after the
// signature, at a retry, for an outside agent's proposal, or under another spelling or name at the same account. Then
// what still works: another payee, another company, and the owner's undo. A software passkey, the stand-in bank, test
// IBANs; nothing reaches the network. (Paid alone by the agents: test/engine-agents.test.ts; set while the payout is
// under way: test/submit-seal.test.ts.)
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { reapplyKeptFreezes } from "../cloud/src/engine/freezesKept.js";
import { cloudPort, guardCron, undoGuard, type GuardCloudEnv } from "../cloud/src/guard.js";
import { ibanSha } from "../src/agents/invoice.js";
import { openDb, type DB } from "../src/db/open.js";
import { invoiceText } from "../src/engine/tryWorld.js";
import { payeeKey } from "../src/guard/types.js";
import { frozenPayee, guardHoldRefusal, setPayeeFreeze } from "../src/policy/guardHold.js";
import { reserveSpend } from "../src/policy/holds.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { pdfOf } from "./fakes/pdf.js";
import { ORIGIN, RP, setOwnAccount, signIn, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

interface Proposal { id: string; status: string; terms_sha256: string; challenge: string; payees: string[]; payee_frozen?: true; facts: [string, string][] }
vi.setConfig({ testTimeout: 60_000 });
const BERGTEX = "Bergtex Textil GmbH", KEY = "bergtex-textil-gmbh", BERGTEX_IBAN = "DE89370400440532013000", OTHER = "Lagerhaus Nord GmbH", OTHER_IBAN = "DE75512108001245126199";
const WHY = { action: "freeze_payee" as const, target: KEY, finding: "payee-swap", why: "a test", from: "detector" as const };

let c: TestCloud, counter = 0, bill = 0;
const ledgers = new Map<string, DB>(), phones = new Map<string, FakeAuthenticator>();
const db = (t: TestTenant) => ledgers.get(t.id)!;

const company = async (slug: string): Promise<TestTenant> => {
  const t = await c.tenant(slug), phone = new FakeAuthenticator("platform");
  phones.set(t.id, phone);
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: t.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: t.session, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
  return t;
};
/** One invoice of this supplier, read by the engine; each its own number and total. */
const invoice = async (t: TestTenant, vendor: "bergtex" | "other" = "bergtex", status = "ready"): Promise<string> => {
  const n = String(++bill).padStart(2, "0"), berg = vendor === "bergtex";
  const own = invoiceText({ supplier: { name: berg ? BERGTEX : OTHER, street: "Textilweg 4", city: "72760 Reutlingen", bic: berg ? "COBADEFFXXX" : "BYLADEM1001" }, invoiceNo: `${berg ? "BTX" : "LN"}-2026-9${n}`,
    amountCents: 20_000 + bill * 3_100, issueDate: "2026-11-02", dueDate: "2026-11-16", iban: berg ? BERGTEX_IBAN : OTHER_IBAN });
  const r = await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: `i-${n}.pdf`, mime: "application/pdf", base64: (await pdfOf(own)).toString("base64") } });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  expect(r.json.invoice, JSON.stringify(r.json)).toMatchObject({ status });
  return (r.json.invoice as { id: string }).id;
};
const pay = async (t: TestTenant, id: string, body?: object): Promise<Proposal> => {
  const r = await c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: t.session, ...(body ? { body } : {}) });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json.proposal as Proposal;
};
const view = async (t: TestTenant, id: string) => (await c.req("GET", `/v1/engine/proposals/${id}`, { key: t.session })).json.proposal as Proposal;
/** Signed with the approval passkey, in a session with a fresh passkey check (the guard may ask for one beside the freeze). */
const approve = async (t: TestTenant, p: Proposal) => c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { terms_sha256: p.terms_sha256, credential: phones.get(t.id)!.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
const retry = (t: TestTenant, id: string) => c.req("POST", `/v1/engine/proposals/${id}/retry`, { key: t.session });
const env = (): GuardCloudEnv => ({ sql: c.env.sql, engine: c.env.engine });
const freeze = (t: TestTenant, e: GuardCloudEnv = env()) => cloudPort(e, () => c.clock.now).freezePayee(t.id, KEY, { ...WHY, tenant: t.id } as never);
const row = (t: TestTenant) => c.env.sql.first<{ id: string }>("SELECT id FROM guard_actions WHERE tenant_id = ? AND action = 'freeze_payee' AND target = ? AND status = 'active'", [t.id, KEY]);
const undo = async (t: TestTenant, headers?: Record<string, string>) => c.req("POST", `/v1/security/guard/${(await row(t))!.id}/undo`, { key: t.session, headers: headers ?? await stepUpHeaders(c, t.session, t.ownerPasskey) });
/** Every transfer this ledger ever wrote: a row is there before the bank is called, so none means no call. */
const sent = (t: TestTenant) => (db(t).prepare("SELECT COUNT(*) AS n FROM transfers").get() as { n: number }).n;
const REFUSED = { status: 423, json: expect.objectContaining({ code: "guard_payee_frozen", error: expect.stringMatching(/froze this payee/) }) as unknown };

beforeAll(() => { c = testCloud({ engine: true, onLedger: (id, l) => { ledgers.set(id, l); } }); }, 120_000);
afterAll(() => { vi.useRealTimers(); c.close(); });

/** A second supplier, added as the pages add one: a person checked its account, and signs exactly that. */
const addOther = async (t: TestTenant): Promise<void> => {
  const id = await invoice(t, "other", "needs_vendor");
  const r = await c.req("POST", `/v1/engine/invoices/${id}/supplier`, { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { how: "called the number on their website", street: "Lagerweg 1", city: "Hamburg", postcode: "20095" } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  const a = await approve(t, r.json.proposal as Proposal);
  expect(a.status, JSON.stringify(a.json)).toBe(200);
};

describe("signing: a payment to a frozen payee is refused (423), whatever it is", () => {
  let A: TestTenant;
  beforeAll(async () => { A = await company("signs"); await addOther(A); }, 120_000);

  it("one payment, found by the guard's own pass; another payee is signed and paid; the undo takes the passkey and frees it", async () => {
    const p = await pay(A, await invoice(A));
    // What a person reads names the payee with more beside it: no fact is the bare name, which is why facts matched nothing.
    expect(p.facts.map(([, v]) => payeeKey(v))).not.toContain(KEY);
    expect(p.payees).toEqual([BERGTEX]);
    expect(p).not.toHaveProperty("payee_frozen");
    const at = c.clock.now.toISOString();
    for (const [seq, event, payload] of [[900001, "payee.change_requested", { vendor: BERGTEX }], [900002, "payee.changed", { vendor: BERGTEX }], [900003, "proposal.created", { vendor: BERGTEX, proposal_id: "P-9001", agent: "treasury" }]] as const) {
      await c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, 'awx-executor', ?, 'chg-1', ?, ?, ?)", [A.id, seq, at, event, JSON.stringify(payload), "0".repeat(64), String(seq).padStart(64, "0")]);
    }
    const pass = await guardCron(env(), c.clock.now);
    expect(pass.report.tenants.find((t) => t.tenant === A.id)!.done.map((x) => [x.action, x.target])).toContainEqual(["freeze_payee", KEY]);
    expect(db(A).prepare("SELECT value FROM settings WHERE key = ?").get(`guard.freeze.${KEY}`)).toEqual({ value: "on" });

    expect(await view(A, p.id)).toMatchObject({ payee_frozen: true });
    expect(await approve(A, p)).toMatchObject(REFUSED);
    expect((await view(A, p.id)).status).toBe("PENDING_APPROVAL");
    expect(sent(A)).toBe(0);

    const other = await pay(A, await invoice(A, "other"));
    expect(other.payees).toEqual([OTHER]);
    expect(await approve(A, other)).toMatchObject({ status: 200, json: { settled: { invoice_status: "paid" } } });
    expect(sent(A)).toBe(1);

    expect((await undo(A, {})).status).toBe(403);
    expect(await approve(A, p)).toMatchObject(REFUSED);
    expect((await undo(A)).status).toBe(200);
    expect(await view(A, p.id)).not.toHaveProperty("payee_frozen");
    expect(await approve(A, p)).toMatchObject({ status: 200, json: { settled: { invoice_status: "paid" } } });
    expect(sent(A)).toBe(2);
    expect((db(A).prepare("SELECT event FROM audit_log WHERE event LIKE 'guard.payee%' ORDER BY seq").all() as { event: string }[]).map((e) => e.event)).toEqual(["guard.payee_frozen", "guard.payee_unfrozen"]);
  });

  it("a batch with one frozen line, and a file for the company's own bank", async () => {
    const before = sent(A), ids = [await invoice(A, "other"), await invoice(A)];
    const r = await c.req("POST", "/v1/engine/batch", { key: A.session, body: { invoice_ids: ids } });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const b = r.json.proposal as Proposal;
    expect([...b.payees].sort()).toEqual([BERGTEX, OTHER]);
    await setOwnAccount(c, A, { name: "Northwind Outdoor B.V.", iban: "BE68 5390 0754 7034", bic: "GKCCBEBB" });
    const f = await pay(A, await invoice(A), { from: "own_bank" });
    expect(f.payees).toEqual([BERGTEX]);
    await freeze(A);
    expect(await approve(A, b)).toMatchObject(REFUSED);
    expect(await approve(A, f)).toMatchObject(REFUSED);
    expect(sent(A)).toBe(before);
    expect(db(A).prepare("SELECT COUNT(*) AS n FROM bank_files").get()).toEqual({ n: 0 });
    // Freed, the file is signed and made; frozen again before anyone took it, it is not handed out.
    expect((await undo(A)).status).toBe(200);
    expect((await approve(A, f)).status).toBe(200);
    await freeze(A);
    const file = () => c.req("GET", `/v1/engine/proposals/${f.id}/bank-file`, { key: A.session });
    expect(await file()).toMatchObject({ status: 409, json: { error: expect.stringMatching(/^payee frozen by Sentinel Guard.*not handed out/) } });
    expect((await undo(A)).status).toBe(200);
    expect((await file()).status).toBe(200);
    expect((await approve(A, b)).status).toBe(200);
    expect(sent(A), "the file's own row, and one for each line").toBe(before + 3);
  });
});

describe("paying: a frozen payee gets nothing, on any route", () => {
  it("frozen after the signature, in its cancel window: when the window ends and at a retry nothing is sent, no line of a batch either; after the undo it is paid once", async () => {
    // A cloud with a real company's defaults: a signed payment waits ten minutes, told on a second channel (a stand-in).
    const plain = c;
    c = testCloud({ engine: true, secureDefaults: true, onLedger: (id, l) => { ledgers.set(id, l); } });
    try {
      c.env.retryDelayMs = 0;
      c.env.outbound = async () => new Response("{}", { status: 200 });
      c.env.alerts = { email: { name: "stand-in", async send() { return { ok: true, status: 200, retryable: false, providerRef: "em_1" }; } }, testMoney: true };
      const A = await company("signed");
      expect((await c.req("POST", "/v1/alerts/targets", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { channel: "email", target: "cfo@example.com" } })).status).toBe(201);
      const p = await pay(A, await invoice(A)), lines = [await invoice(A), await invoice(A)], r = await c.req("POST", "/v1/engine/batch", { key: A.session, body: { invoice_ids: lines } }), b = r.json.proposal as Proposal;
      for (const x of [p, b]) expect((await approve(A, x)).json).toMatchObject({ status: "approved", settled: null, cooldown_until: expect.any(String) });
      await freeze(A);
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 11 * 60_000 });
      c.clock.now = new Date(c.clock.now.getTime() + 11 * 60_000);
      A.session = await signIn(c, "signed", A.ownerPasskey);
      for (const id of [p.id, b.id, p.id]) {
        const again = await retry(A, id);
        expect((again.json.settled as { error: string } | null)?.error ?? JSON.stringify(again.json), id).toMatch(/payee frozen by Sentinel Guard/);
        expect((await view(A, id)).status).toBe("APPROVED");
      }
      expect(sent(A)).toBe(0);
      expect((await undo(A)).status).toBe(200);
      for (const id of [p.id, p.id]) await retry(A, id);
      expect(sent(A)).toBe(1);
      // A batch refused at its window's end is not run again by itself, for a freeze as for any refusal: cancelled, its
      // invoices are free for a new signature.
      expect((await retry(A, b.id)).status).toBe(409);
      expect((await c.req("POST", `/v1/engine/proposals/${b.id}/cancel`, { key: A.session })).status).toBe(200);
      expect((await pay(A, lines[0]!)).status).toBe("PENDING_APPROVAL");
      expect(sent(A)).toBe(1);
    } finally { vi.useRealTimers(); c.close(); c = plain; }
  });

  it("an outside agent's proposal over MCP waits for a person, who cannot sign it; another company with the same supplier is untouched", async () => {
    const A = await company("agents"), B = await company("bystander");
    const token = (await c.req("POST", "/v1/claude/connectors", { key: A.session, body: { name: "Claude (proposes)", propose: true } })).json.token as string;
    await freeze(A);
    const id = await invoice(A);
    const r = await c.req("POST", "/mcp", { key: token, headers: { accept: "application/json, text/event-stream", origin: "null-omit" }, body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "propose_invoice_payment", arguments: { invoice_id: id } } } });
    const out = (r.json.result as { structuredContent: { proposal: { id: string }; paid: boolean } }).structuredContent;
    expect(out, JSON.stringify(r.json)).toMatchObject({ paid: false });
    expect(await approve(A, await view(A, out.proposal.id))).toMatchObject(REFUSED);
    expect(sent(A)).toBe(0);
    const theirs = await pay(B, await invoice(B));
    expect(theirs).not.toHaveProperty("payee_frozen");
    expect(await approve(B, theirs)).toMatchObject({ status: 200, json: { settled: { invoice_status: "paid" } } });
    expect(sent(B)).toBe(1);
  });
});

describe("the freeze is where the money is, or it is not reported", () => {
  it("an engine that cannot be reached, or refuses: the guard says so, keeps no row and does it at its next pass", async () => {
    const A = await company("offline");
    for (const engine of [() => undefined, () => ({ guardFreeze: async () => { throw new Error("offline"); } }), () => ({ guardFreeze: async () => ({ ok: false, reason: "no" }) })] as unknown as GuardCloudEnv["engine"][]) {
      await expect(freeze(A, { sql: c.env.sql, engine })).rejects.toThrow();
      expect(await row(A)).toBeFalsy();
    }
    await freeze(A);
    // The undo either: not freed in the engine, the restriction stands.
    const real = c.env.engine!;
    c.env.engine = ((t: string) => new Proxy(real(t), { get: (e, m) => (m === "guardFreeze" ? async () => { throw new Error("offline"); } : e[m as keyof typeof e]) })) as typeof real;
    try { expect((await undo(A)).status).toBeGreaterThanOrEqual(400); } finally { c.env.engine = real; }
    expect(await row(A)).toBeTruthy();
    expect(db(A).prepare("SELECT value FROM settings WHERE key = ?").get(`guard.freeze.${KEY}`)).toEqual({ value: "on" });
  });

  it("two freezes of one payee: undoing one leaves it frozen, undoing both frees it", async () => {
    const A = await company("twice");
    await freeze(A); await freeze(A);
    const on = () => (db(A).prepare("SELECT value FROM settings WHERE key = ?").get(`guard.freeze.${KEY}`) as { value: string }).value;
    expect((await undo(A)).status).toBe(200); expect(on()).toBe("on");
    expect((await undo(A)).status).toBe(200); expect(on()).toBe("off");
  });

  it("a freeze from before the engine knew them is carried in when it opens, once, and only this company's", async () => {
    const A = await c.tenant("early");
    await cloudPort({ sql: c.env.sql }, () => c.clock.now).freezePayee(A.id, KEY, { ...WHY, tenant: A.id } as never);
    await c.env.sql.run("INSERT INTO guard_actions (tenant_id, id, at, action, target, finding, why, origin, status) VALUES (?, 'ga_old', '', 'freeze_payee', 'someone-else', 'f', 'w', 'detector', 'undone')", [A.id]);
    const p = await pay(A, (await c.req("POST", "/v1/engine/samples/clean", { key: A.session })).json.invoice ? ((await c.req("GET", "/v1/engine/invoices", { key: A.session })).json.items as { id: string; status: string }[]).find((i) => i.status === "ready")!.id : "");
    expect(p).toMatchObject({ payee_frozen: true });
    const rows = () => db(A).prepare("SELECT subject, payload_json FROM audit_log WHERE event = 'guard.payee_frozen'").all() as { subject: string }[];
    expect(rows().map((r) => r.subject)).toEqual([KEY]);
    expect(await reapplyKeptFreezes({ db: db(A), sql: c.env.sql, tenantId: A.id, otherLedger: null })).toEqual([]);
    expect(rows()).toHaveLength(1);
    // A cloud whose guard never ran has no table; one that cannot be read keeps the engine shut.
    const says = (m: string) => ({ all: async () => { throw new Error(m); } }) as never;
    expect(await reapplyKeptFreezes({ db: db(A), sql: says("no such table: guard_actions"), tenantId: A.id, otherLedger: null })).toEqual([]);
    await expect(reapplyKeptFreezes({ db: db(A), sql: says("D1 is overloaded"), tenantId: A.id, otherLedger: null })).rejects.toThrow(/overloaded/);
  });
});

/** A row the guard reads, as the engine's synced audit log has it, at this cloud's clock. */
const happened = (t: TestTenant, event: string, payload: object, minutesAgo = 0) => c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, 'awx-executor', ?, 'chg-1', ?, ?, ?)",
  [t.id, 910_000 + ++bill, new Date(c.clock.now.getTime() - minutesAgo * 60_000).toISOString(), event, JSON.stringify(payload), "0".repeat(64), `r${bill}`.padStart(64, "0")]);
const later = (minutes: number) => { c.clock.now = new Date(c.clock.now.getTime() + minutes * 60_000); };
const pass = async (t: TestTenant, e: GuardCloudEnv = env()) => (await guardCron(e, c.clock.now)).report.tenants.find((x) => x.tenant === t.id);
const frozenIn = (t: TestTenant) => (db(t).prepare("SELECT value FROM settings WHERE key = ?").get(`guard.freeze.${KEY}`) as { value: string } | undefined)?.value === "on";
const proofOf = (t: TestTenant) => ({ kind: "passkey" as const, tenant: t.id, person: t.owner, verified_at: c.clock.now.toISOString(), role: "owner" });
/** This cloud's database, where one statement fails as long as `down.on`. */
const failing = (which: RegExp, down: { on: boolean }): GuardCloudEnv["sql"] => new Proxy(c.env.sql, { get: (s, m) => (m === "run" ? async (q: string, a?: never) => { if (down.on && which.test(q)) throw new Error("D1 is overloaded"); return s.run(q, a); }
  : typeof s[m as keyof typeof s] === "function" ? (s[m as keyof typeof s] as (...x: never[]) => unknown).bind(s) : s[m as keyof typeof s]) });
/** What every case below ends in: a row an owner sees, whose undo frees the payee in the engine too. */
const undoWorks = async (t: TestTenant) => {
  expect(frozenIn(t), "never freed by itself").toBe(true);
  expect(await row(t)).toBeTruthy();
  expect((await undo(t)).status).toBe(200);
  expect([frozenIn(t), await row(t) ?? null]).toEqual([false, null]);
};

describe("a payee frozen in the engine always has a row an owner can undo", () => {
  it("undone, then the engine restored to before the undo: it opens frozen, with a row again", async () => {
    const A = await company("restored");
    await freeze(A);
    expect((await undo(A)).status).toBe(200);
    db(A).prepare("UPDATE settings SET value = 'on' WHERE key = ?").run(`guard.freeze.${KEY}`);
    await reapplyKeptFreezes({ db: db(A), sql: c.env.sql, tenantId: A.id, otherLedger: null, now: () => c.clock.now });
    await reapplyKeptFreezes({ db: db(A), sql: c.env.sql, tenantId: A.id, otherLedger: null, now: () => c.clock.now });
    expect((await c.env.sql.all("SELECT 1 FROM guard_actions WHERE tenant_id = ? AND status = 'active'", [A.id])), "once").toHaveLength(1);
    await undoWorks(A);
  });

  it("two freezes undone at the same moment: the payee is free", async () => {
    const A = await company("both");
    await freeze(A); await freeze(A);
    const ids = (await c.env.sql.all<{ id: string }>("SELECT id FROM guard_actions WHERE tenant_id = ? AND status = 'active'", [A.id])).map((r) => r.id);
    expect(await Promise.all(ids.map((id) => undoGuard(env(), A.id, id, proofOf(A), c.clock.now)))).toEqual(ids.map((id) => ({ ok: true, id })));
    expect([frozenIn(A), await row(A) ?? null]).toEqual([false, null]);
  });

  it("a restart between the undo's two steps: the next pass gives it a row again", async () => {
    const A = await company("halfway");
    await happened(A, "payee.add_requested", { vendor: OTHER });
    await freeze(A);
    // Died after the row was closed: the engine was not reached, and the row was not put back.
    const real = c.env.engine!, engine = ((t: string) => new Proxy(real(t), { get: (e, m) => (m === "guardFreeze" ? async () => { throw new Error("restarted"); } : e[m as keyof typeof e]) })) as typeof real;
    expect(await undoGuard({ sql: failing(/SET status = 'active'/, { on: true }), engine }, A.id, (await row(A))!.id, proofOf(A), c.clock.now)).toMatchObject({ ok: false });
    expect([frozenIn(A), await row(A) ?? null]).toEqual([true, null]);
    later(5);
    await pass(A);
    await undoWorks(A);
  });

  it("frozen in the engine, but its row could not be written, and the finding is a day old: the next pass writes it", async () => {
    const A = await company("no-row"), down = { on: true };
    await happened(A, "recovery.completed", {}, 23 * 60 + 58);
    await happened(A, "payee.add_requested", { vendor: BERGTEX }, 23 * 60 + 57);
    const p = await pass(A, { sql: failing(/INSERT INTO guard_actions/, down), engine: c.env.engine });
    expect(p!.refused.map((r) => r.action.action)).toContain("freeze_payee");
    expect([frozenIn(A), await row(A) ?? null]).toEqual([true, null]);
    later(10);
    await pass(A);
    await undoWorks(A);
    // Undone is undone: the row the pass wrote does not come back.
    later(5);
    await pass(A);
    expect([frozenIn(A), await row(A) ?? null]).toEqual([false, null]);
  });
});

describe("what a person undid is not done again on the same evidence", () => {
  // (A first approval key and a first supplier no longer freeze anything in a company's first week: test/sentinel-signals.test.ts.)
  it("a changed supplier, then a payment to it, freezes it; undone, it stays free until something new happens to it", async () => {
    const A = await company("first-day");
    await happened(A, "payee.changed", { vendor: BERGTEX });
    await happened(A, "proposal.created", { vendor: BERGTEX, proposal_id: "P-9002" });
    await pass(A);
    expect(frozenIn(A)).toBe(true);
    later(5);
    expect((await undo(A)).status).toBe(200);
    later(5);
    const quiet = await pass(A);
    expect(quiet!.skipped.map((a) => [a.action, a.target])).toContainEqual(["freeze_payee", KEY]);
    // Another supplier is news, but not about this one.
    await happened(A, "payee.add_requested", { vendor: OTHER });
    await pass(A);
    expect([frozenIn(A), await row(A) ?? null]).toEqual([false, null]);
    later(5);
    await happened(A, "payee.change_requested", { vendor: BERGTEX });
    await pass(A);
    await undoWorks(A);
  });

  it("the same for a held payment", async () => {
    const A = await company("held-day"), held = () => c.env.sql.first<{ id: string }>("SELECT id FROM guard_actions WHERE tenant_id = ? AND action = 'hold_payment' AND status = 'active'", [A.id]);
    await happened(A, "payee.changed", { vendor: BERGTEX });
    await happened(A, "proposal.created", { vendor: BERGTEX, proposal_id: "P-9001", agent: "treasury" });
    await pass(A);
    later(5);
    expect(await undoGuard(env(), A.id, (await held())!.id, proofOf(A), c.clock.now)).toMatchObject({ ok: true });
    later(5);
    await pass(A);
    expect(await held() ?? null).toBeNull();
    await happened(A, "proposal.created", { vendor: BERGTEX, proposal_id: "P-9001", agent: "treasury" });
    await pass(A);
    expect(await held()).toBeTruthy();
  });
});

describe("one payee under two spellings, and one account under two names", () => {
  const ledger = (key = KEY) => {
    const l = openDb(":memory:");
    const add = l.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method, status) VALUES (?, ?, '0000', ?, 'X', 'EUR', 'SWIFT', ?)");
    add.run("b-now", BERGTEX, ibanSha(BERGTEX_IBAN), "ACTIVE"); add.run("b-old", BERGTEX, "a".repeat(64), "REPLACED"); add.run("b-other", OTHER, "c".repeat(64), "ACTIVE"); add.run("b-accent", "Müller Söhne GmbH", "d".repeat(64), "ACTIVE");
    expect(setPayeeFreeze(l, { payee: key, on: true, by: "purser-guard" }, new Date())).toBe(true);
    return l;
  };
  const single = (o: object) => ({ kind: "supplier_payment", ...o });

  it("the same name, however it is written", () => {
    const l = ledger();
    for (const n of [BERGTEX, "BERGTEX TEXTIL, GmbH", "Bergtex Textil G.m.b.H.", "Bergtex  Textil", "Bergtex Téxtil GmbH"]) expect(frozenPayee(l, single({ beneficiary_name: n })), n).toBe(KEY);
    for (const n of [OTHER, "Bergtex Logistik GmbH", "GmbH", ""]) expect(frozenPayee(l, single({ beneficiary_name: n })), n).toBeNull();
    // A key keeps no accents: the supplier on file says how the name is written.
    const m = ledger(payeeKey("Müller Söhne GmbH")!);
    for (const n of ["Müller Söhne GmbH", "MÜLLER SÖHNE", "Muller Sohne GmbH"]) expect(frozenPayee(m, single({ beneficiary_name: n })), n).toBe("m-ller-s-hne-gmbh");
  });

  it("another name at an account of the frozen payee, today's or a replaced one, in each kind of payment", () => {
    const l = ledger(), sha = ibanSha(BERGTEX_IBAN), renamed = "Nova Handel B.V.";
    l.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('b-renamed', ?, '3000', ?, 'X', 'EUR', 'SWIFT')").run(renamed, sha);
    for (const t of [single({ beneficiary_name: renamed, beneficiary_id: "b-renamed" }), single({ beneficiary_name: renamed, beneficiary_id: "b-old" }), { kind: "bank_file_payment", creditor: { name: renamed, iban_sha256: sha } },
      { kind: "payment_batch", lines: [{ terms: single({ beneficiary_name: OTHER, beneficiary_id: "b-other" }) }, { terms: single({ beneficiary_name: renamed, beneficiary_id: "b-renamed" }) }] }]) {
      expect(guardHoldRefusal(l, "P-0001", t), JSON.stringify(t)).toMatch(/^payee frozen by Sentinel Guard \(guard\.freeze\.bergtex-textil-gmbh\)/);
    }
    expect(guardHoldRefusal(l, "P-0001", single({ beneficiary_name: OTHER, beneficiary_id: "b-other" }))).toBeNull();
    // An agent's own card or testnet purchase names its payee too.
    const buys = (payeeName: string) => reserveSpend(l, { agent: "sourcing", rail: "card", cents: 100, ref: `buy:${payeeName}`, payeeName });
    expect(buys("Bergtex Textil")).toMatch(/^payee_frozen: /);
    expect(buys(OTHER) ?? "").not.toMatch(/payee_frozen/);
    expect(l.prepare("SELECT COUNT(*) AS n FROM holds WHERE ref LIKE 'buy:Berg%'").get()).toEqual({ n: 0 });
    // The CFO's own policy change is never held.
    expect(guardHoldRefusal(l, "P-0001", { kind: "policy_change", vendor: BERGTEX })).toBeNull();
  });
});
