// After the pilot (24 Dec 2026, cloud/src/pilotNext.ts): the closing page's figures, a request to go on or to talk, the
// three answers, and what the platform's owner reads. Refusals first: no key, no agent, no other role, no company that is
// not a pilot, no sixth request a day, no field that does not belong; one company never sees another's; the contact is
// sealed and never in the owner's ping; a quote is a no unless they say yes. Then the days: what is said is what is done.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { holdsNumber } from "./helpers/holdsNumber.js";
import { ADMIN_ROUTE_SCOPES } from "../cloud/src/adminKeys.js";
import { STARTER_WRITES } from "../cloud/src/auth.js";
import { CLOSING_JS, CLOSING_WORDS } from "../cloud/src/consoleClosing.js";
import { CLOSE_DAYS, phaseOf, runPilotEnds } from "../cloud/src/pilotEnd.js";
import { Answers, ASKS_A_DAY, closingOf, followUp, NextAsk, pilotEnds, pilotNextRoutes, saveAsk, todoOf, type Closing } from "../cloud/src/pilotNext.js";
import { NL_EXACT, NL_JS, NL_PATTERNS } from "../cloud/src/consoleNl.js";
import { MIN_FINISHED, savings } from "../cloud/src/savings.js";
import { pilotWindow } from "../cloud/src/pilotWindow.js";
import { eraseUser, OFFBOARD_GRACE_DAYS, offboardEndedPilot } from "../cloud/src/privacy.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { addPerson, ADMIN_TOKEN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import "./support/fieldSealKey.js";

const DAY = 86_400_000, GO = { kind: "go_on", want: "own_invoices", reach: "phone", contact: "+31 20 555 01 23", suits: "Tuesday after two", question: "Can our bookkeeper join?" }, TALK = { kind: "talk", reach: "mail", contact: "sam@firm.example" };
let c: TestCloud, p: TestTenant, q: TestTenant, plain: TestTenant, t0: number, sent: { url: string; body: string }[];
const ask = (body: object, key: string | null = p.session) => c.req("POST", "/v1/pilot/next", { key, body });
const rows = (id = p.id) => c.env.sql.all<{ id: string; contact: string; handled_at: string | null }>("SELECT * FROM pilot_next WHERE tenant_id = ? ORDER BY at", [id]);
const ends = async () => (await c.req("GET", "/v1/admin/pilot/ends", { key: ADMIN_TOKEN })).json.items as Awaited<ReturnType<typeof pilotEnds>>;
const endIn = (days: number, id = p.id) => c.env.sql.run("UPDATE pilot_window SET ends_at = ? WHERE tenant_id = ?", [new Date(c.clock.now.getTime() + days * DAY).toISOString(), id]);

beforeEach(async () => {
  c = testCloud(); sent = [];
  c.env.outbound = async (url, init) => { sent.push({ url, body: JSON.stringify([init?.headers, init?.body]) }); return new Response("{}"); };
  c.env.operatorNtfy = { url: "https://ntfy.sh/purser-ops-test" };
  p = await c.tenant("firm-one", { pilot: true }); q = await c.tenant("firm-two", { pilot: true }); plain = await c.tenant("firm-plain");
  t0 = c.clock.now.getTime();
  for (const x of [p, q]) await pilotWindow(c.env.sql, x.id, c.clock.now);
});
afterEach(() => c.close());

describe("who may ask", () => {
  it("refuses no caller, a key, another role, a company that is not a pilot, and a look around without a passkey", async () => {
    const accountant = await addPerson(c, "firm-one", p.session, "accountant", "Some Accountant");
    expect((await ask(GO, null)).status).toBe(401);
    for (const [key, code] of [[p.key, "pilot_role"], [accountant.session, "pilot_role"], [plain.session, "not_pilot"]] as const) {
      for (const [path, body] of [["/v1/pilot/next", GO], ["/v1/pilot/answers", { miss: "very" }]] as const) {
        const r = await c.req("POST", path, { key, body });
        expect([r.status, r.json.code], `${code} ${path}`).toEqual([403, code]);
      }
    }
    for (const r of ["POST /v1/pilot/next", "POST /v1/pilot/answers"]) expect(STARTER_WRITES.has(r)).toBe(false);
    expect(await rows()).toEqual([]); expect(sent).toEqual([]);
  });

  it("refuses what is not this short form", () => {
    for (const bad of [{ kind: "buy" }, { want: "discount" }, { want: undefined }, { reach: "whatsapp" }, { contact: "" }, { contact: "sam@firm.example" }, { contact: "123" }, { contact: "+31 20 555 01 23 <script>" }, { question: "x".repeat(1001) }, { suits: "x".repeat(121) }, { tenant_id: "t_other" }]) {
      expect(NextAsk.safeParse({ ...GO, ...bad }).success, JSON.stringify(bad)).toBe(false);
    }
    expect(NextAsk.safeParse({ ...TALK, contact: "+31205550123" }).success).toBe(false);
    expect(NextAsk.safeParse({ ...TALK, want: "own_invoices" }).success).toBe(false);
    expect(NextAsk.parse({ ...TALK, question: "one\u0000\u202e\n two" })).toMatchObject({ question: "one two", suits: "" });
    expect(Answers.parse({})).toEqual({ miss: null, missing: "", quote_ok: false });
    for (const bad of [{ miss: "maybe" }, { quote_ok: "yes" }, { quote_ok: 1 }, { publish: true }]) expect(Answers.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });

  it(`takes ${ASKS_A_DAY} a day a company, also when they come at once, and another company's count is its own`, async () => {
    const all = await Promise.all(Array.from({ length: ASKS_A_DAY + 3 }, () => ask(TALK)));
    expect(all.filter((r) => r.status === 201)).toHaveLength(ASKS_A_DAY);
    expect(all.filter((r) => r.status === 429).map((r) => r.json.code)).toEqual(["pilot_asked", "pilot_asked", "pilot_asked"]);
    const nx = new Function("L", "NL", `${NL_JS}; return nx;`)({ x: NL_EXACT, p: NL_PATTERNS }, true) as (s: string) => string;
    expect(nx(String(all.find((r) => r.status === 429)!.json.error))).toBe(`je bedrijf vroeg vandaag al ${ASKS_A_DAY} keer iets; elke vraag wordt gelezen`);
    expect((await ask(TALK, q.session)).status).toBe(201);
    c.clock.now = new Date(t0 + DAY + 1000);
    await saveAsk(c.env.sql, p.id, p.owner, NextAsk.parse(TALK), c.clock.now);
  });

  it("the owner's list and the tick need the platform's admin, by scope; a tick for another company's request does nothing", async () => {
    expect((await ask(GO)).status).toBe(201);
    const id = (await rows())[0]!.id;
    for (const key of [p.session, p.key, null]) {
      expect([401, 403]).toContain((await c.req("GET", "/v1/admin/pilot/ends", { key })).status);
      expect([401, 403]).toContain((await c.req("POST", `/v1/admin/tenants/${p.id}/pilot/next/${id}/done`, { key, body: {} })).status);
    }
    expect(ADMIN_ROUTE_SCOPES["GET /v1/admin/pilot/ends"]).toBe("read");
    expect(ADMIN_ROUTE_SCOPES["POST /v1/admin/tenants/{id}/pilot/next/{request}/done"]).toBe("tenants");
    expect((await c.req("POST", `/v1/admin/tenants/${q.id}/pilot/next/${id}/done`, { key: ADMIN_TOKEN, body: {} })).status).toBe(404);
    expect((await rows())[0]!.handled_at).toBeNull();
    expect((await c.req("POST", `/v1/admin/tenants/${p.id}/pilot/next/${id}/done`, { key: ADMIN_TOKEN, body: {} })).json).toEqual({ done: true });
    expect((await c.req("POST", `/v1/admin/tenants/${p.id}/pilot/next/${id}/done`, { key: ADMIN_TOKEN, body: {} })).status).toBe(404);
  });
});

describe("a request to go on, or to talk", () => {
  it("is kept for that company with the contact sealed; the owner's phone gets the company and the kind only", async () => {
    expect((await ask(GO)).status).toBe(201);
    const [r] = await rows();
    expect(r!.contact).not.toBe(GO.contact); expect(holdsNumber(JSON.stringify(r), GO.contact)).toBe(false);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toContain("firm-one: a new request to go on in Purser Cloud");
    for (const secret of ["555", "Tuesday", "bookkeeper", "phone"]) expect(sent[0]!.body).not.toContain(secret);
    // The company sees that it asked and whether it was answered; the other company sees nothing of it.
    expect((await c.req("GET", "/v1/pilot/closing", { key: p.session })).json).toMatchObject({ pilot: true, may_ask: true, requests: [{ kind: "go_on", reach: "phone", answered: false }] });
    const other = await c.req("GET", "/v1/pilot/closing", { key: q.session });
    expect(other.json).toMatchObject({ pilot: true, requests: [], answers: null });
    expect((await c.req("GET", "/v1/pilot/closing", { key: plain.session })).json).toEqual({ pilot: false });
    // The owner reads all of it, with what to do.
    const [x] = await ends();
    expect(x).toMatchObject({ tenant_id: p.id, slug: "firm-one", todo: "answer_go_on", requests: [{ kind: "go_on", want: "own_invoices", reach: "phone", contact: "+31 20 555 01 23", suits: "Tuesday after two", question: "Can our bookkeeper join?", handled_at: null }] });
    expect((await ends()).map((e) => e.tenant_id)).toEqual([p.id]);
  });

  it("changes nothing of the pilot: no more days, no more invoices, no mail to the company", async () => {
    await c.env.sql.run("UPDATE users SET email = 'owner@firm.example' WHERE tenant_id = ?", [p.id]);
    const before = await pilotWindow(c.env.sql, p.id, c.clock.now);
    await ask(GO);
    expect(await pilotWindow(c.env.sql, p.id, c.clock.now)).toEqual(before);
    expect(sent.every((s) => s.url === "https://ntfy.sh/purser-ops-test")).toBe(true);
  });

  it("keeps nothing of the person once they are erased (test/pilot-waits.test.ts: the request itself waits on), and is gone when the company leaves", async () => {
    await addPerson(c, "firm-one", p.session, "owner", "Second Owner");
    await ask(GO); await ask(TALK, q.session);
    await eraseUser(c.env.sql, p.id, p.owner, "test", c.clock.now);
    expect(await rows()).toEqual([expect.objectContaining({ contact: "", suits: "", question: "", by_user: "[erased]" })]);
    c.clock.now = new Date(t0 + 31 * DAY);
    // While it waits for an answer nothing is closed (test/pilot-waits.test.ts); answered, it goes with the company.
    await c.env.sql.run("UPDATE pilot_next SET handled_at = ? WHERE tenant_id = ?", [c.clock.now.toISOString(), q.id]);
    await offboardEndedPilot(c.env.sql, { tenantId: q.id, endedBefore: new Date(t0 + 30 * DAY).toISOString(), now: c.clock.now });
    expect(await rows(q.id)).toEqual([]);
  });
});

describe("a question sent with an API key", () => {
  it("loses its words when the person who made the key is erased; another person's stays", async () => {
    const second = await addPerson(c, "firm-one", p.session, "owner", "Second Owner");
    const made = await c.req("POST", "/v1/keys", { key: second.session, body: { name: "books", scopes: ["read"] } });
    expect(made.status, JSON.stringify(made.json)).toBe(201);
    for (const [key, text] of [[made.json.api_key as string, "Hers: call me on Monday"], [p.key, "His: one more month"]] as const) expect((await c.req("POST", "/v1/feedback", { key, body: { text, kind: "question" } })).status).toBe(201);
    expect(await rows()).toHaveLength(2);
    await eraseUser(c.env.sql, p.id, second.id, "test", c.clock.now);
    const left = JSON.stringify(await rows());
    expect(left).not.toContain("Hers"); expect(left).toContain("His: one more month");
    expect(await rows()).toHaveLength(2);
    expect(JSON.stringify(await ends())).not.toContain("Hers");
  });
});

describe("the three questions", () => {
  it("are optional, one set a company, and a quote is no unless they say yes", async () => {
    const put = (body: object, key = p.session) => c.req("POST", "/v1/pilot/answers", { key, body });
    expect((await put({ miss: "very", missing: "Our own bank" })).status).toBe(200);
    expect((await c.req("GET", "/v1/pilot/closing", { key: p.session })).json).toMatchObject({ answers: { miss: "very", missing: "Our own bank", quote_ok: false } });
    expect((await put({ miss: "bit", quote_ok: true })).status).toBe(200);
    // The newest answers stand, one row, and the owner's phone was asked once.
    expect(await c.env.sql.all("SELECT miss, missing, quote_ok FROM pilot_answers WHERE tenant_id = ?", [p.id])).toEqual([{ miss: "bit", missing: "", quote_ok: 1 }]);
    expect(sent).toHaveLength(1); expect(sent[0]!.body).not.toContain("bank");
    expect((await c.req("GET", "/v1/pilot/closing", { key: q.session })).json).toMatchObject({ answers: null });
    expect((await ends())[0]).toMatchObject({ answers: { miss: "bit", quote_ok: true } });
  });
});

describe("the days, as the job really does them", () => {
  it("a week, a day, the last day, over", () => {
    const at = (iso: string) => phaseOf("2027-01-10T15:00:00.000Z", new Date(iso));
    expect([at("2027-01-02T23:00:00Z"), at("2027-01-03T01:00:00Z"), at("2027-01-08T23:00:00Z"), at("2027-01-09T00:10:00Z"), at("2027-01-10T14:59:00Z"), at("2027-01-10T15:00:00Z")]).toEqual(["running", "week", "week", "day", "last", "over"]);
  });

  it("says before the end the very days the company is then closed and deleted on", async () => {
    await c.env.sql.run("UPDATE users SET email = 'owner@firm.example' WHERE tenant_id = ?", [p.id]);
    const env = { sql: c.env.sql, origin: c.env.origin, retryDelayMs: 0, alerts: { email: { name: "fake", send: async () => ({ ok: true, status: 200, retryable: false }) } } };
    const said = (await closingOf(c.env.sql, p.id, new Date(t0 + 29.5 * DAY)))!.dates;
    expect(said).toMatchObject({ phase: "last", days_left: 0 });
    await runPilotEnds(env, new Date(t0 + 30 * DAY));
    expect((await closingOf(c.env.sql, p.id, new Date(t0 + 31 * DAY)))!.dates).toMatchObject({ phase: "over", closes_on: said.closes_on, deletes_on: said.deletes_on });
    expect((await runPilotEnds(env, new Date(Date.parse(said.closes_on!) - DAY + 1000))).closed).toBe(0);
    await runPilotEnds(env, new Date(t0 + (30 + CLOSE_DAYS) * DAY));
    expect(await c.env.sql.first("SELECT substr(closed_at, 1, 10) AS closed, delete_after FROM pilot_end WHERE tenant_id = ?", [p.id])).toEqual({ closed: said.closes_on, delete_after: said.deletes_on });
    expect(Date.parse(said.deletes_on!) - Date.parse(said.closes_on!)).toBe(OFFBOARD_GRACE_DAYS * DAY);
  });

  it("over, and no owner could be told: no closing day is claimed, and the owner of Purser reads that he must reach one", async () => {
    await runPilotEnds({ sql: c.env.sql, origin: c.env.origin }, new Date(t0 + 30 * DAY));
    c.clock.now = new Date(t0 + 31 * DAY);
    expect((await closingOf(c.env.sql, p.id, c.clock.now))!.dates).toMatchObject({ phase: "over", closes_on: null, deletes_on: null });
    const x = (await pilotEnds(c.env.sql, c.clock.now)).find((e) => e.tenant_id === p.id)!;
    expect(x.todo).toBe("reach_owner"); expect(x.draft.text).not.toMatch(/closes your account|sluit/);
  });
});

describe("the API's own words for the closing page", () => {
  it("say that the finished invoices counted are the company's own, never the practice ones", () => {
    const said = pilotNextRoutes({} as never).find((r) => r.path === "/v1/pilot/closing")!.summary;
    expect(said).toContain("counted (its own finished invoices)"); expect(said).not.toContain("finished practice invoices");
  });
});

describe("the figures and the text a person sends", () => {
  const C = (o: Partial<Closing> = {}, d: Partial<Closing["dates"]> = {}): Closing => ({ dates: { phase: "over", ends_on: "2027-01-03", days_left: 0, closes_on: "2027-01-17", deletes_on: "2027-02-16", waits: false, latest_on: "2027-03-18", ...d }, own: { total: 14, clean: 11, unknown: 0, collected: 0, stopped: 1, held: 2, paid: 0, open: 0, stopped_cents: { EUR: 27713 } }, practice: { alone: 6, signed: 2, unsaid: 0, failed: 0, held: 2, checked: 0, open: 0, aside: 0, credits: 0, total: 10, stopped: 2, finished: 10 }, hours_minutes: 1188, counted: 10, enough: true, tried: { questions: true, practice: true, signed: true, own: true }, little: false, ...o });

  it("a company that did nothing is told so, with what is still worth trying; nothing is claimed", async () => {
    const x = (await closingOf(c.env.sql, p.id, c.clock.now))!;
    expect(x).toMatchObject({ little: true, hours_minutes: null, tried: { questions: false, practice: false, signed: false, own: false }, own: { total: 0 } });
    await new TenantDb(c.env.sql, p.id).apply([new TenantDb(c.env.sql, p.id).insert("time_told", { id: "main", invoices: 10, invoices_per: "month", hours: 5, hours_per: "month", told_by: p.owner, told_at: c.clock.now.toISOString() })]);
    expect((await closingOf(c.env.sql, p.id, c.clock.now))!.hours_minutes).toBeNull();
  });

  it(`${MIN_FINISHED - 1} finished invoices of its own are too few for hours a month; ${MIN_FINISHED} are enough, and the text says from how many; practice ones never make a month`, async () => {
    const db = new TenantDb(c.env.sql, p.id), at = c.clock.now.toISOString(); let seq = 5000;
    await db.apply([db.insert("time_told", { id: "main", invoices: 100, invoices_per: "month", hours: 20, hours_per: "month", told_by: p.owner, told_at: at })]);
    const paid = async (id: string, practice = false) => {
      await db.apply([db.insert("invoices", { id, vendor: "Firm", invoice_no: id, due_date: "2027-01-30", currency: "EUR", total: "10.00", status: "paid", doc_sha256: "a".repeat(64), received_at: at, updated_at: at, version: 1, body_json: JSON.stringify({ proposal_id: `P-${id}` }), body_sha256: "b".repeat(64) }),
        db.insert("audit_rows", { seq: ++seq, ts: at, actor: "policy", event: "proposal.within_limit", subject: `P-${id}`, payload_json: "{}", prev_hash: "a".repeat(64), row_hash: String(seq).padStart(64, "0") })]);
      if (practice) await c.env.sql.run("INSERT INTO sandbox_generated (tenant_id, invoice_id, scenario, fraud, at) VALUES (?, ?, 'normal', 0, ?)", [p.id, id, at]);
    };
    for (let i = 1; i < MIN_FINISHED; i++) await paid(`PR-${i}`, true);
    expect(await closingOf(c.env.sql, p.id, c.clock.now)).toMatchObject({ little: true, hours_minutes: null, counted: 0, practice: { alone: MIN_FINISHED - 1 } });
    await paid("PR-last", true);
    expect(await closingOf(c.env.sql, p.id, c.clock.now)).toMatchObject({ little: false, hours_minutes: null, counted: 0, own: { total: 0 } });
    for (let i = 1; i < MIN_FINISHED; i++) await paid(`AP-${i}`);
    expect(await closingOf(c.env.sql, p.id, c.clock.now)).toMatchObject({ little: false, hours_minutes: null, counted: MIN_FINISHED - 1, enough: false });
    expect((await savings(db, c.env.sql))!.month).toBeNull();
    await paid("AP-last");
    const x = (await closingOf(c.env.sql, p.id, c.clock.now))!;
    expect(x).toMatchObject({ little: false, counted: MIN_FINISHED, own: { total: MIN_FINISHED, paid: MIN_FINISHED } }); expect(x.hours_minutes).toBeGreaterThan(0);
    expect((await savings(db, c.env.sql))!.month!.saved_minutes).toBe(x.hours_minutes);
    expect(followUp({ lang: "en", to: "", company: "B", closing: x, asked: null }).text).toContain(`Projected from ${MIN_FINISHED} of your own invoices`);
    expect(followUp({ lang: "nl", to: "", company: "B", closing: x, asked: null }).text).toContain(`Doorgerekend uit ${MIN_FINISHED} van je eigen facturen`);
  });

  it("says what is really kept for seven years: nothing without a record, and only this company's own", async () => {
    const kept = async (key = p.session) => (await c.req("GET", "/v1/pilot/closing", { key })).json.kept;
    expect(await kept()).toEqual({ agreement: true, check: true }); // the test's pilot has both
    await c.env.sql.run("DELETE FROM pilot_kyb WHERE tenant_id = ?", [p.id]); expect(await kept()).toEqual({ agreement: true, check: false });
    await c.env.sql.run("DELETE FROM pilot_agreement WHERE tenant_id = ?", [p.id]); expect(await kept()).toEqual({ agreement: false, check: false });
    expect(await kept(q.session)).toEqual({ agreement: true, check: true });
    // The page names one, the other, both, or nothing.
    expect(CLOSING_JS).toContain("K.agreement&&K.check?'d_stays':K.agreement?'d_stays_a':K.check?'d_stays_c':''");
    for (const w of [CLOSING_WORDS.en, CLOSING_WORDS.nl]) { expect(w.d_stays_a).toMatch(/agreement|overeenkomst/); expect(w.d_stays_a).not.toMatch(/check|controle/); expect(w.d_stays_c).toMatch(/check|controle/); expect(w.d_stays_c).not.toMatch(/agreement|overeenkomst/); }
  });

  it("speaks the company's language, from its own counts, with no price, promise, supplier or percentage", () => {
    for (const lang of ["en", "nl"] as const) for (const asked of ["go_on", "talk", null] as const) for (const closing of [C(), C({ little: true, own: { ...C().own, total: 0 }, hours_minutes: null }), C({}, { phase: "week", ends_on: "2027-01-05" }), C({}, { closes_on: null, deletes_on: null })]) {
      const { subject, text } = followUp({ lang, to: "Sam Smith", company: "Bakker\nTechniek", closing, asked });
      expect(subject + text).not.toMatch(/%|€|EUR|price|prijs|contract|guarantee|garantie|partner|certified|discount|korting|undefined|null|0 (hours|uur)/i);
      expect(text).toContain("Bakker Techniek"); expect(text).toMatch(/^(Hi|Hoi) Sam,/); expect(text).toMatch(/\nMax$/);
      // The page by the name the menu gives it in this language.
      if (lang === "nl") expect(text).not.toMatch(/\bHome\b/);
    }
    const en = followUp({ lang: "en", to: "Sam Smith", company: "Bakker Techniek", closing: C(), asked: null }).text;
    expect(en).toContain("14 of your own invoices went in. In 1 Purser saw possible fraud or a double bill.");
    expect(en).toContain("Projected from 10 of your own invoices, Purser saves you about 19 hours a month. That is an estimate.");
    expect(en).toContain("Or would you rather stop? Both are fine."); expect(en).toContain("closes your account on 17 January 2027 and deletes its data 30 days later");
    expect(followUp({ lang: "nl", to: "Sam", company: "B", closing: C(), asked: "go_on" }).text).toContain("Je vroeg om verder te gaan.");
    // The subject says where the pilot stands; one that runs on is not "almost over".
    const subject = (phase: Closing["dates"]["phase"], lang: "en" | "nl", asked: "talk" | null = "talk") => followUp({ lang, to: "Sam", company: "B", closing: C({}, { phase }), asked }).subject;
    expect([subject("running", "en"), subject("running", "nl"), subject("running", "en", null), subject("running", "nl", null)]).toEqual(["Your question about Purser", "Je vraag over Purser", "Your Purser pilot", "Je Purser-pilot"]);
    for (const phase of ["week", "day", "last"] as const) { expect(subject(phase, "en")).toBe("Your Purser pilot is almost over"); expect(subject(phase, "nl")).toBe("Je Purser-pilot loopt bijna af"); }
    expect(subject("over", "en")).toBe("Your Purser pilot, and what next");
    // Who said when it suits them is not asked again; what they typed stays one line of text.
    const said = followUp({ lang: "en", to: "Sam", company: "B", closing: C(), asked: "go_on", suits: "Tuesday\nafter two" }).text;
    expect(said).toContain("You asked to go on. You wrote when it suits you: Tuesday after two."); expect(said).not.toContain("When suits you");
  });

  it("names the one next thing: who asked first, then who could not be told, then the text", async () => {
    const d = C().dates, on = (md: string) => new Date(`2027-${md}T09:00:00.000Z`);
    expect([todoOf([{ kind: "talk" }, { kind: "go_on" }], null, d, on("01-10")), todoOf([{ kind: "talk" }], on("01-10").toISOString(), d, on("01-10")), todoOf([], on("01-10").toISOString(), d, on("01-20")), todoOf([], null, d, on("01-10")), todoOf([], null, { ...d, closes_on: null }, on("01-10")), todoOf([], null, { ...d, phase: "week" }, on("01-01"))])
      .toEqual(["answer_go_on", "answer_talk", "done", "send_after", "reach_owner", "send_before"]);
    // An answer from weeks ago hides nothing that came after it: an owner nobody could tell, the last week, the end.
    const old = "2026-12-12T09:00:00.000Z", fresh = "2027-01-09T09:00:00.000Z";
    expect(todoOf([], fresh, { ...d, closes_on: null }, on("01-10"))).toBe("reach_owner");
    expect(todoOf([], old, d, on("01-10"))).toBe("send_after");
    expect(todoOf([], old, { ...d, phase: "week" }, on("01-01"))).toBe("send_before");
    // Answered in the last week, or since the week before the end began, or while it only runs: nothing more to do.
    expect(todoOf([], "2027-01-02T09:00:00.000Z", d, on("01-05"))).toBe("done");
    expect(todoOf([], "2026-12-28T09:00:00.000Z", { ...d, phase: "last" }, on("01-03"))).toBe("done");
    expect(todoOf([], old, { ...d, phase: "running" }, on("01-01"))).toBe("done");
    // The company that asked stands above one that ends sooner.
    await endIn(3, q.id); await ask(TALK);
    expect((await ends()).map((e) => [e.slug, e.todo])).toEqual([["firm-one", "answer_talk"], ["firm-two", "send_before"]]);
  });
});
