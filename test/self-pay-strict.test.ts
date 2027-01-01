// Paid by itself, what a strict reader asked for (1 Jan 2027; src/engine/selfPay.ts, cloud/src/selfPayRun.ts): each test here
// holds one rule by itself and fails when that rule is taken out. An error or a stop right after the approval; a stranger's
// mail that takes nobody's place; the company's own addresses; a saved mail handed in; the time the mail came; parts
// without a name; a document under a second number; what makes an earlier mail a proof; and the day, here and in the engine.
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { EngineApi } from "../cloud/src/engine/api.js";
import { SELF_PAY_KEPT_TABLE } from "../cloud/src/engine/selfPayKept.js";
import { setCompanyMode } from "../cloud/src/pilot.js";
import { afterFiled, SELF_PAY_RUNS_TABLE } from "../cloud/src/selfPayRun.js";
import { useDocStore } from "../src/ap/docStore.js";
import { audit } from "../src/audit/log.js";
import type { DB } from "../src/db/open.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { noteSelfPaid, selfPayRefusal, type SelfPayAsk } from "../src/engine/selfPay.js";
import { standInBank } from "../src/engine/standInBank.js";
import { parseEml } from "../src/lib/eml.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { PRACTICE_MADE } from "../src/policy/practiceNow.js";
import { writeSelfPay } from "../src/policy/selfPayRule.js";
import { KEY, mailOf, selfPayCloud, selfPayWorld, type Bill, type SelfPayWorld } from "./support/selfPayWorld.js";

const c = selfPayCloud(), FROM = { sender: "billing@bergtex.example" }, env = { sql: c.env.sql, engine: (id: string) => c.env.engine!(id) };
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], now: c.clock.now }); });
afterEach(() => { vi.restoreAllMocks(); vi.setSystemTime(c.clock.now); });
afterAll(() => { vi.useRealTimers(); c.close(); });
vi.setConfig({ testTimeout: 110_000, hookTimeout: 60_000 });
let n = 0;
/** Each its own amount, far enough from the others: two alike within 45 days are held as a possible copy, as always. */
const bill = (no: string, b: Partial<Bill> = {}): Bill => ({ no, total: ((9_100 + (n++ * 1_931) % 15_500) / 100).toFixed(2), ...b });
const ONE = writeSelfPay("250.00", 1, "1000.00"), MANY = writeSelfPay("250.00", 50, "10000.00");
/** Filed while the rule was off, so it was not tried; then the rule is on again. */
const untried = async (w: SelfPayWorld, b: Bill, rule = MANY): Promise<string> => { if ((await w.engine().selfPayState()).on) await w.set(KEY, ""); await w.mail({ bills: [b] }); await w.set(KEY, rule); return (await w.invoice(b.no)).id; };
const ask = (w: SelfPayWorld, o: Partial<SelfPayAsk> = {}): SelfPayAsk => ({ db: w.db(), now: new Date(), sandbox: false, mayPay: () => true, maybeTwice: () => false, ...o });
/** An engine host on a copy of a ledger. */
function hostOn(bytes: Buffer, change: (db: InstanceType<typeof Database>) => void = () => undefined): { host: EngineHost; db: InstanceType<typeof Database> } {
  const db = new Database(bytes); change(db);
  useDocStore(db as unknown as DB, { put: (sha) => sha, get: () => Buffer.alloc(0) });
  const bank = standInBank({ load: () => null, save: () => undefined });
  const host = new EngineHost({ db: db as unknown as DB, reader: parserOnly, rails: { rail: bank, sim: bank }, rp: { rpId: "cloud.test", origin: "https://cloud.test" }, company: { name: "x", lang: "en" }, vault: null, feed: null });
  return { host, db };
}
/** What a restart's resume would take up of this ledger. */
function takesUp(bytes: Buffer, change?: (db: InstanceType<typeof Database>) => void): string[] { const { host, db } = hostOn(bytes, change), { stuck } = host.resumable(); db.close(); return stuck; }
type Claude = { withClaude(task: string, run: (...a: unknown[]) => Promise<unknown>): Promise<unknown> };
/** The step around a payment's planning, with something going wrong right after code approved it. */
const after = (then: () => Promise<unknown>): void => { vi.spyOn(EngineHost.prototype as unknown as Claude, "withClaude").mockImplementation(async (task, run) => { const r = await run(parserOnly, { on: false, client: null }); return task.startsWith("engine.propose:") ? await then() : r; }); };

describe("an error or a stop right after code approved the payment", () => {
  const approved = (w: SelfPayWorld, id: string) => w.db().prepare("SELECT p.proposal_id AS id, p.status FROM proposals p JOIN audit_log a ON a.event = 'ap.self_paid' AND a.subject = ? AND json_extract(a.payload_json, '$.proposal_id') = p.proposal_id").get(id) as { id: string; status: string } | undefined;
  it("an error: it never says it waits for another try, keeps its place here and in the engine, and no restart pays it", async () => {
    const w = await selfPayWorld(c, "fout", { rule: ONE }), was = w.payouts();
    after(() => Promise.reject(new Error("the database did not answer")));
    await w.mail({ bills: [bill("F-1")] });
    const id = (await w.invoice("F-1")).id, p = approved(w, id);
    expect(p).toMatchObject({ status: "APPROVED" });
    expect(await w.row("F-1")).toMatchObject({ outcome: "started", why: "stopped", proposal_id: p!.id });
    expect([w.rows("ap.self_pay_waits"), (await w.engine().selfPayState()).today, w.payouts()]).toEqual([[], 1, was]);
    expect(takesUp(c.copy(w.t.id))).toEqual([]);
    vi.restoreAllMocks();
    await w.mail({ bills: [bill("F-2")] });
    expect(await w.row("F-2")).toMatchObject({ outcome: "waits", why: "day_cap" });
    await c.env.sql.run("DELETE FROM self_pay_runs WHERE tenant_id = ?", [w.t.id]);
    expect(await w.engine().selfPay((await w.invoice("F-2")).id)).toEqual({ outcome: "waits", why: "day_cap" });
    expect(w.payouts()).toBe(was);
  });
  it("a stop: no restart pays it, also where its invoice was not linked to it yet, and it keeps its place", async () => {
    const w = await selfPayWorld(c, "stop", { rule: ONE }), was = w.payouts(), id = await untried(w, bill("G-1"), ONE);
    after(() => new Promise(() => undefined));
    expect(await afterFiled({ ...env, answerMs: 1_500 }, w.t.id, [id], "mail", FROM)).toEqual([{ outcome: "waits", why: "not_known" }]);
    const bytes = c.copy(w.t.id);
    expect(approved(w, id)).toMatchObject({ status: "APPROVED" });
    expect(takesUp(bytes)).toEqual([]);
    expect(takesUp(bytes, (db) => { db.prepare("UPDATE ap_invoices SET proposal_id = NULL, status = 'ready' WHERE id = ?").run(id); })).toEqual([]);
    vi.restoreAllMocks(); c.restart();
    expect([(await w.engine().selfPayState()).today, w.payouts(), (await w.row("G-1"))!.outcome]).toEqual([1, was, "started"]);
  });
});

describe("a payment that the execution guard declined", () => {
  it("waits for a person, is not said to be started, and gives its place back; the engine says which it is", async () => {
    const w = await selfPayWorld(c, "bewaker", { rule: ONE }), id = await untried(w, bill("Z-1"), ONE), was = w.payouts(), real = w.engine();
    for (const [may, outcome] of [[false, "waits"], [true, "started"]] as const) {
      await c.env.sql.run("DELETE FROM self_pay_runs WHERE tenant_id = ?", [w.t.id]);
      const e = { ...env, engine: () => new Proxy({} as EngineApi, { get: (_t, k) => (k === "selfPay" ? async () => ({ outcome: "waits", why: "stopped", proposal_id: "P-9", ...(may ? { may_still_pay: true } : {}) }) : (real as unknown as Record<string | symbol, unknown>)[k]) }) };
      await afterFiled(e, w.t.id, [id], "mail", FROM);
      expect(await w.row("Z-1"), String(may)).toMatchObject({ outcome, why: "stopped", proposal_id: "P-9" });
    }
    const { host, db } = hostOn(c.copy(w.t.id)), p = (db.prepare("SELECT proposal_id AS id FROM ap_invoices WHERE invoice_no = 'BTX-1'").get() as { id: string }).id;
    const declined = async () => { db.pragma("foreign_keys = OFF"); db.prepare("DELETE FROM transfers").run(); db.prepare("UPDATE proposals SET status = 'PENDING_APPROVAL' WHERE proposal_id = ?").run(p); db.prepare("UPDATE ap_invoices SET proposal_id = ?, status = 'waiting_cfo' WHERE id = ?").run(p, id); noteSelfPaid(db as unknown as DB, id, p, new Date()); return { ok: false as const, reason: "the guard declined it" }; };
    const a = await host.selfPay(id, declined);
    expect(a).toEqual({ outcome: "waits", why: "stopped", proposal_id: p });
    expect((await host.selfPayState()).today).toBe(0);
    db.close(); expect(w.payouts()).toBe(was);
  });
});

describe("a payment of it that is approved, runs or has a payout, whoever began that", () => {
  it("is never said to wait for another try, and its place is not given back", async () => {
    const w = await selfPayWorld(c, "loopt"), id = await untried(w, bill("L-1"));
    for (const status of ["APPROVED", "EXECUTING", "PENDING_APPROVAL"]) {
      const { host, db } = hostOn(c.copy(w.t.id)), p = (db.prepare("SELECT proposal_id AS id FROM ap_invoices WHERE invoice_no = 'BTX-1'").get() as { id: string }).id;
      const pay = async () => { db.pragma("foreign_keys = OFF"); db.prepare("DELETE FROM transfers").run(); db.prepare("UPDATE proposals SET status = ? WHERE proposal_id = ?").run(status, p); db.prepare("UPDATE ap_invoices SET proposal_id = ?, status = 'waiting_cfo' WHERE id = ?").run(p, id); throw new Error("the answer was lost"); };
      const a = await host.selfPay(id, pay), open = status !== "PENDING_APPROVAL";
      expect(a, status).toMatchObject({ outcome: "waits", proposal_id: p, ...(open ? { why: "stopped" } : {}) });
      expect([db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'ap.self_pay_waits'").get(), (await host.selfPayState()).today], status).toEqual([{ n: open ? 0 : 1 }, open ? 1 : 0]);
      db.close();
    }
  });
});

describe("whose mail it is, and when it came", () => {
  it("a stranger's mail takes nobody's place in the day, also while it is being looked at", async () => {
    const w = await selfPayWorld(c, "vreemd", { rule: ONE }), good = bill("V-2"), e = w.engine(); let looked = false;
    const slow = (x: EngineApi): EngineApi => new Proxy({} as EngineApi, { get: (_t, k) => k !== "selfPayState" ? (x as unknown as Record<string | symbol, unknown>)[k] : async (of?: string) => { if (of && !looked) { looked = true; await w.mail({ bills: [good] }); } return e.selfPayState(of); } });
    await w.mail({ bills: [bill("V-1")], from: "someone@elsewhere.example", auth: "dkim=pass header.d=elsewhere.example; spf=pass smtp.mailfrom=a@elsewhere.example; dmarc=pass header.from=elsewhere.example" }, slow);
    expect(looked).toBe(true);
    expect([(await w.row("V-1"))!.why, (await w.row("V-2"))!.outcome]).toEqual(["sender_new", "paid"]);
  });
  it("the company's own addresses are no supplier's: a member's, with a part after a plus, and any at a member's domain or the one its identity check names", async () => {
    const w = await selfPayWorld(c, "eigen", { alone: "5000.00", rule: MANY }), email = (v: string | null) => c.env.sql.run("UPDATE users SET email = ? WHERE tenant_id = ?", [v, w.t.id]), was = w.payouts();
    const waits = async (no: string) => { await w.mail({ bills: [bill(no)] }); expect(await w.row(no), no).toMatchObject({ outcome: "waits", why: "source" }); };
    await email("Anna@bergtex.example"); await waits("E-1");
    await email("anna@mail.bergtex.example"); await waits("E-2");
    await email("billing+me@bergtex.example"); await waits("E-3");
    await email("anna@other.example");
    // A member's own free mailbox is that address alone: the service is everybody's.
    const free = { sender: "anna@gmail.com" }, id = await untried(w, bill("E-4")), two = await untried(w, bill("E-5"));
    await email("anna@gmail.com");
    await w.set(KEY, writeSelfPay("250.00", 50, "10000.00", "northwind.example"));
    expect(await afterFiled(env, w.t.id, [id], "mail", free)).toEqual([{ outcome: "waits", why: "source" }]);
    expect(await afterFiled(env, w.t.id, [two], "mail", { sender: "anna2@gmail.com" })).toEqual([{ outcome: "paid", proposal_id: expect.any(String) }]);
    expect(await afterFiled(env, w.t.id, [await untried(w, bill("E-6"))], "mail", { sender: "" })).toEqual([{ outcome: "waits", why: "sender" }]);
    expect(w.payouts()).toBe(was + 1);
  });
  it("where no mail domain of the company's own is known, nothing that comes by mail is paid by itself, in a sandbox too, and the page says what to do; named in the signed rule, it is", async () => {
    const { ownMail } = await import("../cloud/src/selfPayRun.js"), { SELF_PAID_WORDS } = await import("../cloud/src/selfPayView.js");
    for (const [slug, email, k] of [["geen", null, 1], ["gratis", "anna@gmail.com", 2]] as const) {
      const w = await selfPayWorld(c, slug, { email, alone: "5000.00", rule: MANY }), was = w.payouts(), no = `Q-${k}`;
      if (k === 2) await setCompanyMode(c.env.sql, w.t.id, { sandbox: true, pilot: false }, "test", new Date());
      await w.mail({ bills: [bill(no)] });
      expect(await w.row(no), slug).toMatchObject({ outcome: "waits", why: "own_domain" });
      expect([await ownMail(c.env.sql, w.t.id), w.payouts()]).toEqual([[], was]);
      const page = (await c.req("GET", "/v1/engine/policy/security", { key: w.t.session })).json as { self_pay: { own_mail: string[] } };
      expect(page.self_pay?.own_mail, JSON.stringify(page).slice(0, 300)).toEqual([]);
      // Saying it is part of the very rule the CFO signs: without the signature nothing changes, and a service for everybody is refused.
      const named = writeSelfPay("250.00", 50, "10000.00", "northwind.example");
      await w.set(KEY, named, false); expect((await w.engine().selfPayState()).own).toBeUndefined();
      for (const d of ["gmail.com", "hotmail.nl", "northwind", "a b.example"]) await expect(w.set(KEY, writeSelfPay("250.00", 50, "10000.00", d)), d).rejects.toThrow();
      const x = await selfPayWorld(c, `${slug}2`, { email, alone: "5000.00", rule: named }), b4 = x.payouts();
      await x.mail({ bills: [bill(`${no}2`)] });
      expect([(await x.row(`${no}2`))!.outcome, x.payouts()]).toEqual(["paid", b4 + 1]);
      await x.mail({ bills: [bill(`${no}3`)], from: "billing@mail.northwind.example", auth: "dkim=pass header.d=northwind.example; spf=pass smtp.mailfrom=a@northwind.example; dmarc=pass header.from=mail.northwind.example" });
      expect(await x.row(`${no}3`)).toMatchObject({ outcome: "waits", why: "source" });
    }
    for (const l of ["en", "nl"] as const) expect(SELF_PAID_WORDS[l].own_domain).toMatch(l === "en" ? /Tell Purser your company's own mail domain/ : /Vertel Purser eerst het eigen maildomein/);
  });
  it("a mail somebody saved and handed in proves nothing, whatever it says of itself, and is not paid by itself", async () => {
    const w = await selfPayWorld(c, "map", { first: false }), hand = async (b: Bill) => { const r = await c.req("POST", "/v1/engine/documents", { key: w.t.session, body: { filename: "saved.eml", mime: "message/rfc822", base64: (await mailOf({ bills: [b] }, new Date())).toString("base64"), arrived_at: new Date().toISOString() } }); return r.status; };
    // A field the route does not know is refused, and without it the mail has no time of its own.
    expect(await hand(bill("U-0"))).toBe(400);
    const save = async (b: Bill) => { const r = await c.req("POST", "/v1/engine/documents", { key: w.t.session, body: { filename: "saved.eml", mime: "message/rfc822", base64: (await mailOf({ bills: [b] }, new Date())).toString("base64") } }); expect(r.status, JSON.stringify(r.json)).toBe(200); return (await w.invoice(b.no)).id; };
    const { setStatus } = await import("../src/ap/store.js"), first = await save(bill("U-1")); setStatus(w.db(), first, "paid", "system");
    const own = await save(bill("U-2"));
    expect(await afterFiled(env, w.t.id, [own], "mail", FROM)).toEqual([{ outcome: "waits", why: "source" }]);
    await w.mail({ bills: [bill("U-3")] });
    expect(await w.row("U-3")).toMatchObject({ outcome: "waits", why: "sender_new" });
    expect(w.payouts()).toBe(0);
  });
  it("counts from when the mail came: not before the rule was signed, and not more than an hour ago, however late it is filed", async () => {
    const w = await selfPayWorld(c, "tijd", { rule: null }), was = w.payouts(), early = await w.store({ bills: [bill("T-1")] });
    vi.setSystemTime(new Date(c.clock.now.getTime() + 60_000)); await w.set(KEY, MANY);
    await w.file(early);
    expect(await w.row("T-1")).toMatchObject({ outcome: "waits", why: "off" });
    const late = await w.store({ bills: [bill("T-2")] });
    vi.setSystemTime(new Date(c.clock.now.getTime() + 62 * 60_000));
    await w.file(late);
    expect(await w.row("T-2")).toMatchObject({ outcome: "waits", why: "not_payable" });
    expect(w.payouts()).toBe(was);
  });
  it("a part without a name is another file too; a picture that is only shown is none", async () => {
    const w = await selfPayWorld(c, "deel"), was = w.payouts();
    await w.mail({ bills: [bill("P-1")], files: [{ name: "", type: "application/octet-stream", bytes: Buffer.from("something else") }] });
    expect(await w.row("P-1")).toMatchObject({ outcome: "waits", why: "several_in_mail" });
    expect(w.payouts()).toBe(was);
    const one = (head: string) => parseEml(Buffer.from(`From: a@b.example\r\nContent-Type: multipart/mixed; boundary=x\r\n\r\n--x\r\nContent-Type: text/plain\r\n\r\nhello\r\n--x\r\n${head}\r\n\r\ndata\r\n--x--`)).beside;
    for (const [head, n] of [["Content-Type: application/octet-stream", 1], ["Content-Type: text/calendar", 1], ["Content-Type: text/plain\r\nContent-Disposition: attachment", 1], ["Content-Type: message/rfc822", 1], ["Content-Type: multipart/mixed", 1], ["Content-Type: image/gif\r\nContent-ID: <logo>", 0], ["Content-Type: image/png; name=logo.png\r\nContent-ID: <logo>\r\nContent-Disposition: inline", 0], ["Content-Type: text/html", 0]] as const) expect(one(head), head).toBe(n);
  });
  it("a document that was paid by itself, or begun, under another number is not begun again", async () => {
    const w = await selfPayWorld(c, "nummer", { alone: "5000.00", rule: MANY }), was = w.payouts();
    for (const [k, outcome] of (["paid", "sent", "started", "waits"] as const).entries()) {
      const no = `N-${k + 1}`, id = await untried(w, bill(no)), sha = (await w.invoice(no)).doc_sha256;
      await c.env.sql.run("INSERT INTO self_pay_runs (tenant_id, invoice_id, doc_sha256, at, day, cents, outcome, why, proposal_id) VALUES (?, ?, ?, '2026-11-01', '2026-11-01', 1, ?, NULL, NULL)", [w.t.id, `AP-9-${outcome}`, sha, outcome]);
      expect((await afterFiled(env, w.t.id, [id], "mail", FROM))[0], outcome).toMatchObject(outcome === "waits" ? { outcome: "paid" } : { outcome: "waits", why: "same_bill" });
    }
    expect(w.payouts()).toBe(was + 1);
  });
});

describe("one rule at a time, in the engine", () => {
  let w: SelfPayWorld, id: string, first: string;
  const change = (table: string, column: string, key: string, of: string, to: (was: string) => string, held: string): void => {
    const was = (w.db().prepare(`SELECT ${column} AS v FROM ${table} WHERE ${key} = ?`).get(of) as { v: string }).v, now = to(was);
    expect(now, `${table}.${column} is another one`).not.toBe(was);
    w.db().prepare(`UPDATE ${table} SET ${column} = ? WHERE ${key} = ?`).run(now, of);
    try { expect(selfPayRefusal(ask(w), id), `${table}.${column}`).toBe(held); } finally { w.db().prepare(`UPDATE ${table} SET ${column} = ? WHERE ${key} = ?`).run(was, of); }
    expect(selfPayRefusal(ask(w), id)).toBeNull();
  };
  beforeAll(async () => { w = await selfPayWorld(c, "regels"); id = await untried(w, bill("R-1")); first = (await w.invoice("BTX-1")).id; });
  const sha = async (x: string) => (await w.engine().invoice(x))!.doc_sha256;

  it("nothing speaks against this one; each below changes one thing of it and puts it back", () => { expect(selfPayRefusal(ask(w), id)).toBeNull(); });
  it("the earlier mail's invoice had another account", () => change("ap_invoices", "reading_json", "id", first, (v) => v.replaceAll("DE89370400440532013000", "DE75512108001245126199"), "sender_new"));
  it("the earlier mail's invoice was another supplier's", () => change("ap_invoices", "vendor", "id", first, () => "Ridgeline Data Ltd", "sender_new"));
  it("the earlier mail's own sender was not shown", async () => change("ap_documents", "meta_json", "sha256", await sha(first), (v) => v.replace('"sender_auth":"pass', '"sender_auth":"fail'), "sender_new"));
  it("the earlier mail was from another address", async () => change("ap_documents", "meta_json", "sha256", await sha(first), (v) => v.replace('"from_address":"billing@', '"from_address":"sales@'), "sender_new"));
  it("the earlier mail was handed in, not mailed", async () => change("ap_documents", "meta_json", "sha256", await sha(first), (v) => v.replace('"arrived_at"', '"arrived_"'), "sender_new"));
  it("the earlier invoice was not paid", () => change("ap_invoices", "status", "id", first, () => "rejected", "sender_new"));
  it("a check left a word, if only a warning", () => change("ap_invoices", "findings_json", "id", id, () => JSON.stringify([{ code: "overdue", level: "warn", detail: "x" }]), "finding"));
  it("it says that it takes the place of another bill, in its own words", async () => {
    const no = await untried(w, bill("R-2", { heading: "CORRECTED INVOICE", more: ["This invoice replaces BTX-1."] }));
    expect(selfPayRefusal(ask(w), no)).toBe("same_bill");
    change("ap_documents", "meta_json", "sha256", await sha(id), (v) => v.replace('"from_address"', '"says_it_replaces":"yes","from_address"'), "same_bill");
  });
  it("it was read from a picture", () => {
    w.db().prepare("INSERT INTO ap_scan_readings (invoice_id, doc_sha256, agreed, differ_json, boxes_json, readings, model, read_at) SELECT id, doc_sha256, 1, '[]', '[]', 2, 'm', received_at FROM ap_invoices WHERE id = ?").run(id);
    expect(selfPayRefusal(ask(w), id)).toBe("finding");
    w.db().prepare("DELETE FROM ap_scan_readings WHERE invoice_id = ?").run(id);
  });
  it("the supplier has another account on file, or stands on file twice", () => {
    change("beneficiaries", "iban_sha256", "name", "Bergtex Textil GmbH", () => "0".repeat(64), "supplier");
    w.db().prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) SELECT 'ben_twice', name, iban_last4, 'f' || substr(iban_sha256, 2), bic, currency, method FROM beneficiaries WHERE name = 'Bergtex Textil GmbH'").run();
    expect(selfPayRefusal(ask(w), id)).toBe("supplier");
    w.db().prepare("DELETE FROM beneficiaries WHERE beneficiary_id = 'ben_twice'").run();
  });
  it("the day's sum is used, by one cent; the number is not", async () => {
    await w.set(KEY, writeSelfPay("250.00", 50, "300.00"));
    const now = new Date(), total = Number((await w.invoice("R-1")).total) * 100, day = (await w.engine().selfPayState()).day, left = Math.round(30_000 - total);
    audit(w.db(), "system", "ap.self_pay_started", "AP-7001", { day, cents: left }, now);
    expect(selfPayRefusal(ask(w), id)).toBeNull();
    audit(w.db(), "system", "ap.self_pay_started", "AP-7002", { day, cents: 1 }, now);
    expect(selfPayRefusal(ask(w), id)).toBe("day_cap");
  });
  it("a limit that nobody signed is none, and one the CFO signed is", async () => {
    const u = await selfPayWorld(c, "standaard", { alone: null });
    expect(setSystemDefaultAloneLimit(u.db(), "900.00", new Date())).toBe(true);
    const x = await untried(u, bill("D-1"));
    expect(selfPayRefusal(ask(u), x)).toBe("over_limit");
    await u.set("ap.alone_eur", "800.00");
    expect(selfPayRefusal(ask(u), x)).toBeNull();
  });
  it("Purser's own mark counts in a sandbox only for the very document it names", async () => {
    const s = await selfPayWorld(c, "merk"), mark = async (no: string, other: boolean) => { const x = await untried(s, bill(no)), i = await s.invoice(no); audit(s.db(), "system", PRACTICE_MADE, x, { doc_sha256: other ? "e".repeat(64) : i.doc_sha256, vendor: i.vendor, invoice_no: i.invoice_no, amount: i.total, currency: i.currency }); return x; };
    const right = await mark("K-1", false), wrong = await mark("K-2", true);
    expect([selfPayRefusal(ask(s, { sandbox: true }), right), selfPayRefusal(ask(s, { sandbox: true }), wrong), selfPayRefusal(ask(s), right)]).toEqual([null, "source", "source"]);
  });
});

describe("a bill of which its mail says that it takes the place of another", () => {
  it("an e-invoice that calls itself a corrected invoice (type 384) says so by its code alone", async () => {
    const w = await selfPayWorld(c, "ecode", { first: false, alone: null, rule: null }), xml = readFileSync("fixtures/peppol/handcrafted-bergtex-invoice.xml", "utf8"), said: unknown[] = [];
    for (const code of ["380", "384"]) {
      const r = await w.engine().upload({ bytes: Buffer.from(xml.replace("InvoiceTypeCode>380", `InvoiceTypeCode>${code}`)), filename: `bill-${code}.xml`, mime: "application/xml" });
      said.push((w.db().prepare("SELECT json_extract(meta_json, '$.says_it_replaces') AS v FROM ap_documents WHERE sha256 = ?").get(r.sha256) as { v: unknown }).v);
    }
    expect(said).toEqual([null, "yes"]);
  });
  it("in the subject, in the mail's words or in the file's name: it waits; one that only names an older bill is paid", async () => {
    const w = await selfPayWorld(c, "vervangt", { alone: "5000.00", rule: MANY }), was = w.payouts(); let k = 0;
    const why = async (m: { subject?: string; body?: string; heading?: string; more?: string[] }) => { const no = `X-${++k}`; await w.mail({ bills: [{ no, total: (90 + k * 11.37).toFixed(2), ...(m.more ? { more: m.more } : {}) }], ...(m.subject ? { subject: m.subject } : {}), ...(m.body ? { body: m.body } : {}) }); const r = (await w.row(no))!; return r.outcome === "waits" ? r.why : r.outcome; };
    for (const m of [{ subject: "Correction to invoice BTX-1" }, { body: "Hello,\nhere is our new invoice. Invoice BTX-1 is hereby cancelled.\nRegards" }, { body: "Deze factuur vervangt BTX-1." }, { body: "Betaal factuur BTX-1 niet, maar deze." }, { subject: "CORRECTED: invoice" }, { body: "Invoice BTX-1 was wrong, please use this one." }, { more: ["Supersedes BTX-1"] }, { more: ["In place of BTX-1"] }]) expect(await why(m), JSON.stringify(m)).toBe("same_bill");
    expect(w.payouts()).toBe(was);
    for (const m of [{ subject: "Invoice, see also BTX-1" }, { body: "This is the second part, after BTX-1." }, { more: ["See also invoice BTX-1"] }]) expect(await why(m), JSON.stringify(m)).toBe("paid");
    expect(w.payouts()).toBe(was + 3);
  });
});

describe("the day in the cloud's own rows, whatever the engine says", () => {
  it("the number, and by itself the sum: full, and the engine is not asked to pay", async () => {
    const w = await selfPayWorld(c, "wolk", { rule: writeSelfPay("250.00", 3, "500.00") }), day = (await w.engine().selfPayState()).day; let asked = 0;
    const counting = { ...env, engine: () => new Proxy({} as EngineApi, { get: (_t, k) => (k === "selfPay" ? async () => { asked++; return { outcome: "waits", why: "finding" }; } : (w.engine() as unknown as Record<string | symbol, unknown>)[k]) }) };
    const row = (n: number, cents: number) => c.env.sql.run("INSERT INTO self_pay_runs (tenant_id, invoice_id, doc_sha256, at, day, cents, outcome, why, proposal_id) VALUES (?, ?, 'x', '', ?, ?, 'sent', NULL, NULL)", [w.t.id, `AP-8${n}`, day, cents]);
    const go = async (no: string, total: string) => (await afterFiled(counting, w.t.id, [await untried(w, bill(no, { total }), writeSelfPay("250.00", 3, "500.00"))], "mail", FROM))[0];
    await w.set(KEY, ""); await c.env.sql.exec(SELF_PAY_RUNS_TABLE); await row(1, 30_000);
    expect(await go("C-1", "200.01")).toEqual({ outcome: "waits", why: "day_cap" }); expect(asked).toBe(0);
    expect(await go("C-2", "150.00")).toEqual({ outcome: "waits", why: "finding" }); expect(asked).toBe(1);
    await row(2, 1); await row(3, 1);
    expect(await go("C-3", "90.00")).toEqual({ outcome: "waits", why: "day_cap" }); expect(asked).toBe(1);
  });
  it("its tables are the migration's, word for word", () => {
    const sql = readFileSync("cloud/migrations/0167_self_pay.sql", "utf8");
    for (const t of [SELF_PAY_RUNS_TABLE, SELF_PAY_KEPT_TABLE]) expect(sql).toContain(`${t};`);
  });
});

describe("a rule that could not be noted outside the engine", () => {
  it("is not called done: it holds, and the page says that it has to be pressed again; once noted it is", async () => {
    const w = await selfPayWorld(c, "buiten"), run = c.env.sql.run.bind(c.env.sql), off = { by: "Owner", byId: w.t.owner, freshPasskey: false };
    const away = vi.spyOn(c.env.sql, "run").mockImplementation((q, p) => (/self_pay_kept/.test(q) ? Promise.reject(new Error("D1 timed out")) : run(q, p)));
    expect(await w.engine().changeSecurity([{ key: KEY, to: "" }], off)).toMatchObject({ ok: false, code: "not_kept", reason: expect.stringMatching(/could not note it/) });
    expect((await w.engine().selfPayState()).on).toBe(false);
    // Beside another setting it speaks for that rule alone: the other one was done, and is said to be.
    const both = await w.engine().changeSecurity([{ key: KEY, to: "" }, { key: "ap.alone_eur", to: "" }], off);
    expect(both).toMatchObject({ ok: true, not_kept: expect.stringMatching(/could not note it/) });
    away.mockRestore();
    await w.engine().sync();
    expect(await c.env.sql.first("SELECT mark FROM self_pay_kept WHERE tenant_id = ?", [w.t.id])).toEqual({ mark: "" });
  });
});
