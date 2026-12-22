// A payment from the company's own bank around a pilot's last day, and while it is held (22 Dec 2026), through the pages'
// own routes with a real company's defaults: after the last day no file is made and none is handed out, also when it was
// signed before, when the day passes during the ask, and when the day cannot be read; with more days there is exactly one
// file. What the bank did is still recorded after the end. Held: no file until the approver lets it go, and then one.
// Fakes only, published test IBANs, no network.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { filedRegister } from "../cloud/src/engine/filedPayouts.js";
import { pilotOver, pilotWindow } from "../cloud/src/pilotWindow.js";
import { EngineHost } from "../src/engine/host.js";
import type { EmailProvider } from "../cloud/src/alerts.js";
import type { DB } from "../src/db/open.js";
import { bankFileIds } from "../src/payouts/bankFile.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { bankDay, fill } from "./support/bankFileLedger.js";
import { boundProof, ORIGIN, RP, setOwnAccount, signIn, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const OWN_IBAN = "BE68539007547034", OWN = { name: "Northwind Outdoor B.V.", iban: "BE68 5390 0754 7034", bic: "GKCCBEBB" };
const DEBIT = readFileSync(new URL("./fixtures/camt053/statement-debit.xml", import.meta.url), "utf8");
type Proposal = { id: string; terms_sha256: string; challenge: string };
let c: TestCloud, T: TestTenant, slug = "", counter = 0, phone: FakeAuthenticator;
const ledgers = new Map<string, DB>();
const email: EmailProvider = { name: "stand-in", send: async () => ({ ok: true, status: 200, retryable: false }) };

const db = () => ledgers.get(T.id)!;
const get = (path: string) => c.req("GET", path, { key: T.session });
const later = async (ms: number) => { c.clock.now = new Date(c.clock.now.getTime() + ms); vi.setSystemTime(c.clock.now); T.session = await signIn(c, slug, T.ownerPasskey); };
const file = (id: string) => get(`/v1/engine/proposals/${id}/bank-file`);
const files = (id: string) => (db().prepare("SELECT COUNT(*) AS n FROM bank_files WHERE proposal_id = ?").get(id) as { n: number }).n;
const taken = () => (db().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'bank_file.downloaded'").get() as { n: number }).n;
const retry = (id: string) => c.req("POST", `/v1/engine/proposals/${id}/retry`, { key: T.session });
const release = async (id: string) => c.req("POST", `/v1/engine/proposals/${id}/release`, { key: T.session, headers: await stepUpHeaders(c, T.session, T.ownerPasskey) });
const lastDay = (at: Date) => c.env.sql.run("UPDATE pilot_window SET ends_at = ? WHERE tenant_id = ?", [at.toISOString(), T.id]);
const home = async () => (await get("/v1/home")).json as { stands: Record<string, string> };

/** A pilot company with its own account set and its keys and payees past their first wait; `told`: with an alert channel. */
async function company(name: string, told: boolean) {
  slug = name; counter = 0; phone = new FakeAuthenticator("platform"); T = await c.tenant(name, { pilot: true });
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: T.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: T.session, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
  expect((await setOwnAccount(c, T, OWN)).status).toBe(200);
  if (told) expect((await c.req("POST", "/v1/alerts/targets", { key: T.session, headers: await stepUpHeaders(c, T.session, T.ownerPasskey), body: { channel: "email", target: "cfo@example.com" } })).status).toBe(201);
  await pilotWindow(c.env.sql, T.id, c.clock.now);
  await later(25 * 3_600_000);
}
/** One bill, planned from the own bank and signed; it waits. */
async function signed() {
  const invoice = ((await c.req("POST", "/v1/engine/samples/clean", { key: T.session })).json.invoice as { id: string }).id;
  const r = await c.req("POST", `/v1/engine/invoices/${invoice}/pay`, { key: T.session, body: { from: "own_bank" } });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  const p = r.json.proposal as Proposal;
  const send = c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: T.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
  return { invoice, p, send };
}
const lineOf = (pid: string, over: Record<string, string>) => {
  const f = db().prepare("SELECT terms_sha256, request_id FROM bank_files WHERE proposal_id = ?").get(pid) as { terms_sha256: string; request_id: string };
  const inv = JSON.parse((db().prepare("SELECT i.extracted_json AS j FROM invoices i JOIN proposals p ON json_extract(p.terms_json, '$.invoice_no') = i.invoice_no WHERE p.proposal_id = ?").get(pid) as { j: string }).j) as { amount: string; iban: string };
  return fill(DEBIT, { E2E: bankFileIds(f.terms_sha256, f.request_id).endToEndId, ACCOUNT: OWN_IBAN, AMOUNT: inv.amount, CREDITOR_IBAN: inv.iban, MSG_ID: `STMT-${pid}`, REF: `REF-${pid}`, DAY: bankDay(), ...over });
};

beforeAll(() => {
  c = testCloud({ engine: true, tryIt: {}, secureDefaults: true, onLedger: (id, l) => { ledgers.set(id, l); } });
  c.env.retryDelayMs = 0; c.env.outbound = async () => new Response("{}", { status: 200 });
  c.env.alerts = { email, testMoney: true };
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(c.clock.now);
}, 120_000);
afterAll(() => { vi.useRealTimers(); c.close(); });
vi.setConfig({ testTimeout: 120_000 });

describe("around a pilot's last day", () => {
  it("signed before the end with a waiting time that ends after it: no file; with more days exactly one, and Home never says it is on its way", async () => {
    await company("eastwind", true);
    const { invoice, p, send } = await signed(), a = await send;
    expect(a.json, JSON.stringify(a.json)).toMatchObject({ status: "approved", settled: null, cooldown_until: expect.any(String) });
    expect((await home()).stands).toEqual({ [invoice]: "file" });
    await lastDay(new Date(c.clock.now.getTime() + 5 * 60_000));
    await later(Date.parse(a.json.cooldown_until as string) - c.clock.now.getTime() + 1_000);
    // What the object's alarm asks when the waiting time is over.
    const r = await c.env.engine!(T.id).retry(p.id);
    expect(r).toMatchObject({ status: "nothing_to_retry", message: expect.stringMatching(/^Your pilot ended on /), again_at: expect.any(String) });
    expect((await retry(p.id)).status).toBe(409);
    expect([files(p.id), (await file(p.id)).status]).toEqual([0, 404]);
    await lastDay(new Date(c.clock.now.getTime() + 86_400_000));
    await retry(p.id); await retry(p.id);
    expect(files(p.id)).toBe(1);
    const one = await file(p.id), two = await file(p.id);
    expect(one.status).toBe(200);
    expect(two.json).toEqual(one.json);
  });

  it("begun and not filed when the pilot ended: the hourly resume leaves it and writes nothing, and with more days makes one file", async () => {
    const { p, send } = await signed(); await send;
    await lastDay(new Date(c.clock.now.getTime() - 1_000));
    db().prepare("UPDATE proposals SET status = 'EXECUTING' WHERE proposal_id = ?").run(p.id);
    const log = () => (db().prepare("SELECT COUNT(*) AS n FROM audit_log").get() as { n: number }).n, before = log();
    // The object's own resume (src/engine/host.ts), over this ledger, with what the cloud hands it.
    const over = () => pilotOver(c.env.sql, T.id, new Date()), rail = { outside: { ...filedRegister(c.env.sql, T.id), over, payeeAtAirwallex: () => false, atAirwallex: <X>(fn: () => Promise<X>) => fn(), findAtAirwallex: async () => undefined } };
    const host = new EngineHost({ db: db(), reader: null as never, rails: { rail, sim: rail } as never, over, rp: { rpId: RP, origin: ORIGIN }, company: { name: "x", lang: "en" }, vault: null, feed: null });
    const resume = () => host.resume();
    for (let n = 0; n < 3; n++) expect((await resume()).resumed).toEqual([]);
    expect([log(), files(p.id)]).toEqual([before, 0]);
    await lastDay(new Date(c.clock.now.getTime() + 86_400_000));
    expect((await resume()).resumed).toEqual([{ id: p.id, outcome: "EXECUTED" }]);
    expect((await resume()).resumed).toEqual([]);
    expect(files(p.id)).toBe(1);
  });

  it("after the last day the file is not handed out: no bytes and no row that it was read, also when the day passes during the ask or cannot be read", async () => {
    const id = (db().prepare("SELECT proposal_id AS id FROM bank_files ORDER BY rowid LIMIT 1").get() as { id: string }).id, before = taken();
    const refused = async (why: RegExp) => { const r = await file(id); expect(r.status, JSON.stringify(r.json)).toBe(409); expect(r.json.error).toMatch(why); expect(JSON.stringify(r.json)).not.toMatch(/Document|<IBAN>/); expect(taken()).toBe(before); };
    const open = new Date(c.clock.now.getTime() + 86_400_000);
    await lastDay(new Date(c.clock.now.getTime() - 1_000));
    await refused(/^Your pilot ended on \d{4}-\d{2}-\d{2}: the file is not handed out\./);
    // It passes while the register outside the ledger is written, the one wait of a download.
    await lastDay(open);
    await c.env.sql.exec("CREATE TRIGGER day_passes AFTER UPDATE ON filed_payouts BEGIN UPDATE pilot_window SET ends_at = '2026-01-01T00:00:00.000Z'; END");
    await refused(/^Your pilot ended on 2026-01-01: the file is not handed out\./);
    await c.env.sql.exec("DROP TRIGGER day_passes");
    // Unreadable: nobody knows whether the pilot still runs, so nothing is handed out.
    await lastDay(open);
    await c.env.sql.exec("ALTER TABLE pilot_window RENAME COLUMN ends_at TO ends_at_x");
    await refused(/could not be read/);
    await c.env.sql.exec("ALTER TABLE pilot_window RENAME COLUMN ends_at_x TO ends_at");
    expect((await file(id)).status).toBe(200);
  });

  it("what the bank did is still recorded after the last day: a statement, and an owner's answer to a check", async () => {
    const id = (db().prepare("SELECT proposal_id AS id FROM bank_files ORDER BY rowid LIMIT 1").get() as { id: string }).id;
    await lastDay(new Date(c.clock.now.getTime() - 1_000));
    const add = (xml: string) => c.fetch(`${ORIGIN}/v1/engine/bank-statements`, { method: "POST", headers: { authorization: `Bearer ${T.session}`, "content-type": "application/xml", origin: ORIGIN }, body: xml });
    const s = await add(lineOf(id, { AMOUNT: "1.00" }));
    expect(s.status, await s.clone().text()).toBe(200);
    const state = async () => ((await get("/v1/engine/invoices")).json.items as { own_bank?: { state: string } }[]).find((i) => i.own_bank)!.own_bank!.state;
    expect(await state()).toBe("check");
    const reason = "I called the bank and asked about this line";
    const said = await c.req("POST", `/v1/engine/proposals/${id}/own-bank-check`, { key: T.session, body: { answer: "paid", reason, ...(await boundProof(c, T.session, T.ownerPasskey, { action: "clear_check", target: id, other: "paid", text: reason })) } });
    expect(said.status, JSON.stringify(said.json)).toBe(200);
    expect(await state()).toBe("confirmed");
    expect(files(id)).toBe(1);
  });
});

describe("held, because what was signed could be told to nobody", () => {
  it("no file while the channel is still being told; let go once it is held: exactly one file, and it is let go once", async () => {
    await company("westwind", false);
    const { invoice, p, send } = await signed();
    expect((await send).json).toMatchObject({ status: "approved", settled: null });
    expect((await home()).stands).toEqual({ [invoice]: "no_channel" });
    await later(11 * 60_000);
    expect((await retry(p.id)).status).toBe(409);
    expect([files(p.id), (await file(p.id)).status]).toEqual([0, 404]);
    // Still being told: the record says awaiting, and nobody lets go what may yet be told.
    db().prepare("UPDATE engine_confirmations SET state = 'awaiting', at = ? WHERE proposal_id = ?").run(new Date().toISOString(), p.id);
    expect((await release(p.id)).status).toBe(409);
    expect(files(p.id)).toBe(0);
    db().prepare("UPDATE engine_confirmations SET state = 'held' WHERE proposal_id = ?").run(p.id);
    const r = await release(p.id);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(files(p.id)).toBe(1);
    expect((await release(p.id)).status, "not held any more").toBe(409);
    await retry(p.id);
    expect(files(p.id)).toBe(1);
    expect((await file(p.id)).status).toBe(200);
  });
});
