// A company with no alert channel, as every new pilot company is (22 Dec 2026): what was signed can be told on no second
// channel, so the payment is held (src/policy/cooldown.ts, unchanged). The pages say so before and after the signature,
// and the signed-in approver can let it go; before, no page did, and a pilot's first payment stood still for good.
// The rule stays: who may let it go, when, and every check asked again. Fakes only, no network.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { TODAY_WORDS } from "../cloud/src/consoleToday.js";
import { pilotWindow } from "../cloud/src/pilotWindow.js";
import { setFreeze } from "../cloud/src/platformFreeze.js";
import { MESSAGES } from "../src/ui/i18n.js";
import type { DB } from "../src/db/open.js";
import { CONFIRMATION_LOST, CONFIRMATION_SILENT } from "../src/engine/host.js";
import { HELD_JS, HELD_KEY_JS } from "../cloud/src/consoleHeld.js";
import { NO_ALERT_TARGET, type EmailProvider } from "../cloud/src/alerts.js";
import { addPerson, ORIGIN, RP, signIn, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

type Proposal = { id: string; status: string; terms_sha256: string; challenge: string };
type Engine = { alert_channels: number; cancel_window: { minutes: number; waiting: { proposal_id: string }[]; held: { proposal_id: string; state: string; reason?: string | null }[] } };
let c: TestCloud, A: TestTenant, slug = "", counter = 0;
const ledgers = new Map<string, DB>();
let phone: FakeAuthenticator;
const minutes = async (m: number) => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + m * 60_000 });
  c.clock.now = new Date(c.clock.now.getTime() + m * 60_000);
  A.session = await signIn(c, slug, A.ownerPasskey);
};
const get = async <T>(path: string) => (await c.req("GET", path, { key: A.session })).json as T;
const engine = () => get<Engine>("/v1/engine");
const approve = (p: Proposal) => c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: A.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
/** The release as the page asks for it: with a fresh Face ID of the owner; bare: without one. */
const bare = (id: string, key: string) => c.req("POST", `/v1/engine/proposals/${id}/release`, { key });
const release = async (id: string) => c.req("POST", `/v1/engine/proposals/${id}/release`, { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey) });
const retry = (id: string) => c.req("POST", `/v1/engine/proposals/${id}/retry`, { key: A.session });
const home = () => get<{ stands: Record<string, string>; stopped_by: Record<string, string> }>("/v1/home");
const own = async (question: string) => {
  const r = await c.req("POST", "/v1/ask/company", { key: A.session, body: { question }, headers: { "cf-connecting-ip": "198.51.100.7" } });
  return (await r.res.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l) as { type: string; text?: string }).filter((e) => e.type === "delta").map((e) => e.text).join("");
};
const paidOf = (id: string) => (ledgers.get(A.id)!.prepare("SELECT COUNT(*) AS n FROM transfers t JOIN proposals p ON t.request_id = json_extract(p.terms_json, '$.transfer_request_id') WHERE p.proposal_id = ?").get(id) as { n: number }).n;
/** One more invoice, signed: approved, not paid, and told to nobody. */
const signed = async (): Promise<{ p: Proposal; invoice: string }> => {
  const up = await c.req("POST", "/v1/engine/samples/clean", { key: A.session });
  const invoice = (up.json.invoice as { id: string }).id;
  const r = await c.req("POST", `/v1/engine/invoices/${invoice}/pay`, { key: A.session });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  const p = r.json.proposal as Proposal, a = await approve(p);
  expect(a.json, JSON.stringify(a.json)).toMatchObject({ status: "approved", settled: null, cooldown_until: expect.any(String) });
  return { p, invoice };
};

/** A fresh company, its owner signed in and this phone able to sign; nobody set an alert channel. */
const company = async (name: string, pilot = false) => {
  slug = name; counter = 0; phone = new FakeAuthenticator("platform"); A = await c.tenant(name, { pilot });
  const start = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
};

beforeAll(() => { c = testCloud({ engine: true, tryIt: {}, secureDefaults: true, onLedger: (id, db) => { ledgers.set(id, db); } }); });
afterAll(() => { vi.useRealTimers(); c.close(); });

vi.setConfig({ testTimeout: 60_000 });
describe("signed, with nobody told on a second channel", () => {
  it("held, and said so; refused to a key, a clerk and another company; let go by the approver it is paid, once", async () => {
    const B = await c.tenant("bakery");
    await company("northwind");
    // Before the signature the page can already say it: the waiting time is on and no channel is set.
    expect(await engine()).toMatchObject({ alert_channels: 0, cancel_window: { minutes: 10 } });
    const { p, invoice } = await signed();
    expect((await engine()).cancel_window.held).toMatchObject([{ proposal_id: p.id, state: "held" }]);
    expect(await get("/v1/home")).toMatchObject({ stands: { [invoice]: "no_channel" } });
    // Its waiting time over, it still pays nothing by itself.
    await minutes(11);
    expect((await c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: A.session })).status).toBe(409);
    const clerk = await addPerson(c, "northwind", A.session, "clerk");
    expect((await bare(p.id, A.key)).status, "an API key").toBe(403);
    expect((await bare(p.id, clerk.session)).status, "a clerk").toBe(403);
    const other = await signIn(c, "bakery", B.ownerPasskey);
    expect((await c.req("POST", `/v1/engine/proposals/${p.id}/release`, { key: other, headers: await stepUpHeaders(c, other, B.ownerPasskey) })).status, "another company").toBe(404);
    // The hold is there because the page itself may be false: a tap alone, also right after signing in, is too little.
    const tap = await bare(p.id, A.session); expect(tap.status).toBe(403); expect(tap.json).toMatchObject({ code: "step_up_required" });
    expect(paidOf(p.id)).toBe(0);
    expect((await engine()).cancel_window.held).toHaveLength(1);
    const r = await release(p.id);
    expect(r.json, JSON.stringify(r.json)).toMatchObject({ settled: { invoice_status: "paid" } });
    expect((await release(p.id)).status, "not held any more").toBe(409);
    expect(paidOf(p.id)).toBe(1);
    expect((await get<{ stands: object }>("/v1/home")).stands).toEqual({});
  });

  it("let go inside its waiting time it still waits, and can still be cancelled; a payment that is not held is not let go", async () => {
    await company("southwind");
    const { p, invoice } = await signed();
    expect((await release(p.id)).json).toMatchObject({ status: "waits_in_window", settled: null });
    expect((await engine()).cancel_window).toMatchObject({ held: [], waiting: [{ proposal_id: p.id }] });
    expect(await get("/v1/home")).toMatchObject({ stands: { [invoice]: "signed" } });
    expect((await release(p.id)).status).toBe(409);
    expect((await c.req("POST", `/v1/engine/proposals/${p.id}/cancel`, { key: A.session })).status).toBe(200);
    expect((await get<{ stands: object }>("/v1/home")).stands).toEqual({});
    expect(paidOf(p.id)).toBe(0);
  });

  it("the terms changed by one cent after the signature: let go, it is refused and nothing is paid", async () => {
    await company("eastwind");
    const { p } = await signed();
    await minutes(11);
    const db = ledgers.get(A.id)!, was = (db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(p.id) as { terms_json: string }).terms_json;
    const terms = JSON.parse(was) as { amount: { value: string } | string };
    const cent = (v: string) => (Math.round(Number(v) * 100) + 1) / 100;
    if (typeof terms.amount === "string") terms.amount = cent(terms.amount).toFixed(2); else terms.amount.value = cent(terms.amount.value).toFixed(2);
    db.prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = ?").run(JSON.stringify(terms), p.id);
    const r = await release(p.id);
    expect((r.json.settled as { invoice_status?: string } | null)?.invoice_status ?? "refused").not.toBe("paid");
    expect(paidOf(p.id)).toBe(0);
  });

  it("with all payments stopped: let go, nothing is paid", async () => {
    await company("westwind");
    const { p } = await signed();
    const stop = (await c.req("POST", "/v1/engine/emergency-stop", { key: A.session, body: { on: true } })).json.proposal as Proposal;
    expect((await approve(stop)).json).toMatchObject({ status: "approved" });
    await minutes(11);
    const r = await release(p.id);
    expect((r.json.settled as { invoice_status?: string } | null)?.invoice_status ?? "refused", JSON.stringify(r.json)).not.toBe("paid");
    expect(paidOf(p.id)).toBe(0);
  });

  it("the guard's hold is said at once and stays a hold beside this one: letting go of the one pays nothing while the other stands", async () => {
    await company("guardco");
    const { p, invoice } = await signed(), stand = async () => (await get<{ stands: Record<string, string> }>("/v1/home")).stands[invoice];
    const guard = (on: boolean) => c.env.engine!(A.id).guardHold({ proposal_id: p.id, on, by: "test" });
    await guard(true); expect(await stand()).toBe("guard");
    await minutes(11);
    expect((await release(p.id)).status).toBeLessThan(500);
    expect(await stand()).toBe("guard"); expect(paidOf(p.id)).toBe(0);
    await guard(false); expect(await stand()).toBe("signed");
  });

  it("signed just before a pilot ends: after the last day it is not let go, not tried again and not approved, and the ended page says so; with more days it goes", async () => {
    slug = "pilotco"; counter = 0; phone = new FakeAuthenticator("platform"); A = await c.tenant(slug, { pilot: true });
    const start = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
    await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
    // The approver chose a window of their own, so this one waits: by itself a sandbox payment goes out at once (src/policy/practiceNow.ts).
    const w = (await c.req("POST", "/v1/engine/policy/cooldown", { key: A.session, body: { minutes: 5 } })).json.proposal as Proposal; expect((await approve(w)).json).toMatchObject({ status: "approved" });
    const day = (d: number) => new Date(c.clock.now.getTime() + d * 86_400_000).toISOString().slice(0, 10), typed = async (no: string, price = "120.00") => {
      const r = await c.req("POST", "/v1/sandbox/invoices", { key: A.session, body: { supplier: { name: "Bergtex Textil GmbH", iban: "DE89370400440532013000", bic: "COBADEFFXXX", language: "en" }, invoice_no: no, issue_date: day(0), due_date: day(20), currency: "EUR", lines: [{ description: "Linen, 10 m", quantity: 1, unit_price: price }] } });
      expect(r.status, JSON.stringify(r.json)).toBe(201); return (r.json.invoice as { id: string }).id;
    };
    const invoice = await typed("END-1"); await typed("END-2", "95.00");
    const p = (await c.req("POST", `/v1/engine/invoices/${invoice}/pay`, { key: A.session })).json.proposal as Proposal;
    expect((await approve(p)).json).toMatchObject({ status: "approved", settled: null });
    await minutes(11);
    // The last day passes, on the engine's clock and on the worker's.
    await c.env.sql.run("UPDATE pilot_window SET ends_at = ? WHERE tenant_id = ?", [new Date(Math.min(Date.now(), c.clock.now.getTime()) - 1000).toISOString(), A.id]);
    const no1 = await release(p.id); expect(no1.status).toBe(403); expect(no1.json).toMatchObject({ code: "pilot_ended" });
    const no2 = await retry(p.id); expect(no2.status).toBe(409); expect(no2.json.error).toMatch(/pilot/i);
    // Past the page's own gate too: neither the engine's retry nor its resume begins it, and the rail would refuse the create.
    const again = await c.env.engine!(A.id).retry(p.id);
    expect(again.status).toBe("nothing_to_retry"); expect(Date.parse(again.again_at!)).toBeGreaterThan(Date.now());
    expect(paidOf(p.id)).toBe(0);
    const next = ((await get<{ items: { id: string; status: string }[] }>("/v1/invoices?limit=50")).items.find((i) => i.status === "ready"))!.id;
    const no = await c.req("POST", `/v1/engine/invoices/${next}/pay`, { key: A.session });
    expect(no.status).toBe(403); expect(no.json).toMatchObject({ code: "pilot_ended" });
    expect(TODAY_WORDS.en.over_p).toMatch(/stays unpaid, unless your pilot is extended/); expect(TODAY_WORDS.nl.over_p).toMatch(/blijft onbetaald, tenzij je pilot wordt verlengd/);
    // More days from the platform owner: let go now, it is paid, once.
    await c.env.sql.run("UPDATE pilot_window SET ends_at = ? WHERE tenant_id = ?", [new Date(Math.max(Date.now(), c.clock.now.getTime()) + 5 * 86_400_000).toISOString(), A.id]);
    expect((await release(p.id)).json).toMatchObject({ settled: { invoice_status: "paid" } }); expect(paidOf(p.id)).toBe(1);
  });

  // --- Still being told, told, or not reached (the reviewer's first point) -------------------------------------------------
  /** A company with one e-mail channel whose provider answers when the test says so. */
  const channel = async (name: string) => {
    await company(name);
    let answer!: (ok: boolean) => void; const work: Promise<unknown>[] = [], gate = new Promise<boolean>((r) => { answer = r; });
    c.env.outbound ??= async () => new Response("{}", { status: 200 });
    const was = { alerts: c.env.alerts, waitUntil: c.env.waitUntil, retryDelayMs: c.env.retryDelayMs };
    c.env.retryDelayMs = 0; c.env.waitUntil = (p) => { work.push(p); };
    let slow = false;
    const email: EmailProvider = { name: "stand-in", send: async () => { const ok = slow ? await gate : true; return ok ? { ok: true, status: 200, retryable: false } : { ok: false, status: 400, retryable: false }; } };
    c.env.alerts = { email, testMoney: true };
    expect((await c.req("POST", "/v1/alerts/targets", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { channel: "email", target: "cfo@example.com" } })).status).toBe(201);
    slow = true;
    return { answer: async (ok: boolean) => { answer(ok); await Promise.all(work); }, restore: () => Object.assign(c.env, was) };
  };

  it("a slow channel: while it is being told nothing is held and nothing is let go; told, it is paid after its waiting time", async () => {
    const ch = await channel("slowco");
    try {
      const { p, invoice } = await signed();
      expect(JSON.stringify((await engine()).cancel_window.held)).toMatch(/"state":"awaiting"/);
      expect((await home()).stands).toEqual({ [invoice]: "signed" });
      const early = await release(p.id); expect(early.status, "the second channel is not skipped").toBe(409); expect(early.json.error).toMatch(/still telling/);
      // The alarm at the end of a short waiting time asks again a minute later, so it is not forgotten.
      await ch.answer(true);
      expect((await engine()).cancel_window).toMatchObject({ held: [], waiting: [{ proposal_id: p.id }] });
      expect((await release(p.id)).status, "told, so there is nothing to let go").toBe(409);
      await minutes(11);
      expect((await retry(p.id)).json).toMatchObject({ settled: { invoice_status: "paid" } }); expect(paidOf(p.id)).toBe(1);
    } finally { ch.restore(); }
  });

  it("a failing channel: held once it is known, for that reason, and then let go", async () => {
    const ch = await channel("failco");
    try {
      const { p, invoice } = await signed();
      await ch.answer(false);
      const h = (await engine()).cancel_window.held; expect(h).toMatchObject([{ proposal_id: p.id, state: "held" }]); expect(h[0]!.reason).toMatch(/failed/);
      expect((await home()).stands).toEqual({ [invoice]: "no_channel" });
      expect((await release(p.id)).json).toMatchObject({ status: "waits_in_window" });
    } finally { ch.restore(); }
  });

  it("a channel that never answers: after ten minutes it is held, and only then a person lets it go", async () => {
    const ch = await channel("deafco");
    try {
      const { p, invoice } = await signed();
      const alarm = await c.env.engine!(A.id).retry(p.id); expect(alarm.status).toBe("nothing_to_retry");
      await minutes(9); expect((await release(p.id)).status).toBe(409);
      await minutes(2); expect((await engine()).cancel_window.held).toMatchObject([{ state: "held", reason: CONFIRMATION_SILENT }]);
      expect((await retry(p.id)).status).toBe(409);
      expect((await home()).stands).toEqual({ [invoice]: "no_channel" });
      expect((await release(p.id)).json).toMatchObject({ settled: { invoice_status: "paid" } }); expect(paidOf(p.id)).toBe(1);
      await ch.answer(true); expect(paidOf(p.id)).toBe(1);
    } finally { ch.restore(); }
  });

  it("the card's reason is the one at the time: no channel then, whatever was set since; not reached; or nobody can tell", async () => {
    const key = (why: string | null) => (new Function("t", "why", `${HELD_KEY_JS};return heldText(why)`) as (t: (k: string) => string, why: string | null) => string)((k) => k, why);
    expect(key(NO_ALERT_TARGET)).toBe("cs.eng.held"); expect(key("0 sent, 1 failed, 0 capped")).toBe("cs.eng.held_failed");
    for (const why of [CONFIRMATION_LOST, CONFIRMATION_SILENT]) expect(key(why)).toBe("cs.eng.held_silent");
    await company("laterco");
    const { p } = await signed();
    const was = c.env.alerts; c.env.alerts = { email: { name: "stand-in", send: async () => ({ ok: true, status: 200, retryable: false }) }, testMoney: true };
    try {
      await c.req("POST", "/v1/alerts/targets", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { channel: "email", target: "cfo@example.com" } });
      const e = await engine(); expect(e.alert_channels).toBe(1); expect(e.cancel_window.held).toMatchObject([{ proposal_id: p.id, state: "held", reason: NO_ALERT_TARGET }]);
    } finally { c.env.alerts = was; }
  });

  it("let go while all payments are stopped: not on its way but stopped, with the reason, on Home and in Ask; started again, an owner tries it once more", async () => {
    await company("stopco");
    const { p, invoice } = await signed();
    const stop = async (on: boolean) => { const q = (await c.req("POST", "/v1/engine/emergency-stop", { key: A.session, body: { on } })).json.proposal as Proposal; expect((await approve(q)).json).toMatchObject({ status: "approved" }); };
    await stop(true); await minutes(11);
    await release(p.id); expect(paidOf(p.id)).toBe(0);
    expect(await home()).toMatchObject({ stands: { [invoice]: "blocked" }, stopped_by: { [invoice]: "policy_hold" } });
    expect((await c.req("GET", `/v1/engine/proposals/${p.id}`, { key: A.session })).json.proposal).toMatchObject({ status: "APPROVED", blocked: { check: "policy_hold" } });
    const one = await own(`Is ${invoice} paid?`); expect(one).toMatch(/not paid.*stopped/i); expect(one).not.toMatch(/on its way/);
    expect(await own("What is waiting for me?")).toMatch(/stopped before it was sent/);
    await stop(false);
    expect((await retry(p.id)).json).toMatchObject({ settled: { invoice_status: "paid" } }); expect(paidOf(p.id)).toBe(1);
  });

  it("a signed batch is held, shown on each of its invoices and let go as one; each line is paid once", async () => {
    await company("batchco");
    const ids: string[] = []; for (const s of ["clean", "within"]) { const up = await c.req("POST", `/v1/engine/samples/${s}`, { key: A.session }); if (up.json.invoice) ids.push((up.json.invoice as { id: string }).id); }
    const r = await c.req("POST", "/v1/engine/batch", { key: A.session, body: { invoice_ids: ids } }); expect(r.status, JSON.stringify(r.json)).toBeLessThan(300);
    const b = r.json.proposal as Proposal, planned = r.json.planned as { id: string; proposal_id: string }[]; expect(planned.length).toBeGreaterThan(0);
    expect((await approve(b)).json).toMatchObject({ status: "approved", settled: null });
    for (const l of planned) {
      expect((await home()).stands[l.id], l.id).toBe("no_channel");
      expect((await c.req("GET", `/v1/engine/proposals/${l.proposal_id}`, { key: A.session })).json.proposal).toMatchObject({ batch: b.id });
      expect((await release(l.proposal_id)).status, "a line is not let go alone").toBe(409);
    }
    expect((await engine()).cancel_window.held).toMatchObject([{ proposal_id: b.id, state: "held" }]);
    await minutes(11);
    expect((await release(b.id)).status).toBe(200);
    for (const l of planned) expect(paidOf(l.proposal_id), l.id).toBe(1);
  });

  it("the card names a time only when it goes out then: not while all payments are stopped, while Purser is, or when the pilot ends first", () => {
    const go = new Function("t", "note", `${/const goesNever=.*;/.exec(HELD_KEY_JS)![0]}${/const goesNote=.*;?/.exec(HELD_JS)![0]};return goesNote`)((k: string) => k, (x: string, cls: string) => [x, cls]) as (eng: object | null, at: string, when: string, cls?: string) => string[];
    const at = "2026-12-22T14:02:00.000Z", says = (eng: object | null) => go(eng, at, "at 14:02");
    expect(says({ emergency_stop: { on: true } })).toEqual(["cs.eng.goes_stopped", "warn"]);
    expect(says({ emergency_stop: { on: false }, frozen: true })).toEqual(["cs.eng.goes_frozen", "warn"]);
    for (const e of ["2026-12-22T14:01:00.000Z", at]) expect(says({ pilot_ends_at: e }), e).toEqual(["cs.eng.goes_over", "warn"]);
    for (const eng of [null, { emergency_stop: { on: false } }, { pilot_ends_at: "2026-12-22T14:03:00.000Z" }]) expect(says(eng)).toEqual(["at 14:02", "info"]);
    for (const m of [MESSAGES.en, MESSAGES.nl] as Record<string, string>[]) for (const k of ["stopped", "frozen", "over"]) { expect(m[`cs.eng.goes_${k}`]).toBeTruthy(); expect(m[`cs.eng.goes_${k}`]).not.toContain("{when}"); }
    expect(MESSAGES.en["cs.eng.goes_stopped"]).toContain("If its waiting time ends before then, an owner has to try it again.");
  });

  it("the engine's answer says so itself: Purser stopped for every company, and when a pilot ends", async () => {
    await company("goesnot");
    expect(await engine()).not.toHaveProperty("frozen"); expect(await engine()).not.toHaveProperty("pilot_ends_at");
    await company("goespilot", true);
    await pilotWindow(c.env.sql, A.id, c.clock.now);
    await setFreeze(c.env.sql, { on: true, by: "x", reason: "a test of the freeze", now: c.clock.now });
    try { expect(await engine()).toMatchObject({ frozen: true, pilot_ends_at: expect.stringMatching(/^\d{4}-/) }); } finally { await setFreeze(c.env.sql, { on: false, by: "x", reason: "over", now: c.clock.now }); }
  });

  it("a batch let go while all payments are stopped: each line says stopped, is not run again by itself, and is freed by cancelling it", async () => {
    await company("batchstop");
    const ids: string[] = []; for (const s of ["clean", "within"]) { const up = await c.req("POST", `/v1/engine/samples/${s}`, { key: A.session }); ids.push((up.json.invoice as { id: string }).id); }
    const r = await c.req("POST", "/v1/engine/batch", { key: A.session, body: { invoice_ids: ids } }), b = r.json.proposal as Proposal, line = (r.json.planned as { id: string; proposal_id: string }[])[0]!;
    expect((await approve(b)).json).toMatchObject({ status: "approved" });
    const old = ((await c.req("GET", `/v1/engine/proposals/${line.proposal_id}`, { key: A.session })).json.proposal as Proposal).terms_sha256 as string, cancel = (id: string) => c.req("POST", `/v1/engine/proposals/${id}/cancel`, { key: A.session });
    expect((await cancel(line.proposal_id)).status, "a line goes with its batch while that still runs").toBe(409);
    const stop = async (on: boolean) => { const q = (await c.req("POST", "/v1/engine/emergency-stop", { key: A.session, body: { on } })).json.proposal as Proposal; expect((await approve(q)).json).toMatchObject({ status: "approved" }); };
    await stop(true); await minutes(11);
    expect((await release(b.id)).status).toBe(200);
    expect((await home()).stands[line.id]).toBe("blocked"); expect(paidOf(line.proposal_id)).toBe(0);
    expect((await c.req("GET", `/v1/engine/proposals/${line.proposal_id}`, { key: A.session })).json.proposal).toMatchObject({ status: "APPROVED", blocked: { check: "policy_hold" } });
    await stop(false);
    const alone = await retry(line.proposal_id); expect([alone.status, JSON.stringify(alone.json)]).toEqual([409, expect.stringMatching(/is a line of batch/)]); expect(paidOf(line.proposal_id)).toBe(0);
    expect((await cancel(line.proposal_id)).status).toBe(200); expect((await cancel(line.proposal_id)).status).toBe(409);
    // On new terms and a new signature it is paid, once; the old ones never run.
    const again = await c.req("POST", `/v1/engine/invoices/${line.id}/pay`, { key: A.session }); expect(again.status, JSON.stringify(again.json)).toBe(200);
    const q = again.json.proposal as Proposal; expect(q.id).not.toBe(line.proposal_id); expect((await approve(q)).json).toMatchObject({ status: "approved" });
    await minutes(11); expect((await release(q.id)).status).toBe(200);
    // The request id is the bill's (never pay twice), so both name the one payout there is; it went out on the new signature.
    expect(paidOf(q.id)).toBe(1); expect(ledgers.get(A.id)!.prepare("SELECT approval_sha256 FROM transfers").all()).toEqual([{ approval_sha256: q.terms_sha256 }]); expect(q.terms_sha256).not.toBe(old);
  });
});
