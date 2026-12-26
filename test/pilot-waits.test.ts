// A firm that asked to go on or to talk is not closed while nobody answered it (24 Dec 2026, cloud/src/pilotEnd.ts,
// cloud/src/privacy.ts offboardEndedPilot). Refusals first: no close on the ordinary day, none when the request comes at the
// very moment of the close, none in the days after the answer. Then the other side: a firm that asked nothing is closed as
// before, an answered one is closed after the days it is told, and an unanswered one at the upper limit that every page
// says; its request is still there then, for a person to answer, until the company's data is deleted. While it waits the
// firm stays read-only, and the platform's owner is told every few days, by the firm's address and the days only.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ANSWERED_DAYS, CLOSE_DAYS, REMIND_DAYS, runPilotEnds, WAIT_DAYS, type PilotEndEnv } from "../cloud/src/pilotEnd.js";
import { closingOf, NextAsk, pilotEnds, saveAsk } from "../cloud/src/pilotNext.js";
import { pilotWindow, requireOpenPilot } from "../cloud/src/pilotWindow.js";
import { eraseUser, OFFBOARD_GRACE_DAYS, offboardEndedPilot, purgeExpired } from "../cloud/src/privacy.js";
import { NL_EXACT, NL_JS, NL_PATTERNS } from "../cloud/src/consoleNl.js";
import { PILOT_JS, PILOT_WORDS } from "../cloud/src/consolePilot.js";
import { OPS_WORDS } from "../cloud/src/consolePilotOps.js";
import { TODAY_JS, TODAY_WORDS } from "../cloud/src/consoleToday.js";
import { addPerson, ADMIN_TOKEN, signIn, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import "./support/fieldSealKey.js";

const DAY = 86_400_000, ask = (kind: "go_on" | "talk" = "go_on") => NextAsk.parse({ kind, ...(kind === "go_on" ? { want: "more_time" } : {}), reach: "phone", contact: "+31 20 555 01 23" });
let c: TestCloud, p: TestTenant, q: TestTenant, t0: number, mails: { to: string; text: string }[], pings: string[];
const at = (days: number) => (c.clock.now = new Date(t0 + days * DAY)), on = (days: number) => new Date(t0 + days * DAY).toISOString().slice(0, 10);
const env = (): PilotEndEnv => ({ sql: c.env.sql, origin: c.env.origin, retryDelayMs: 0, operatorNtfy: { url: "https://ntfy.sh/purser-ops-test" },
  outbound: async (url, init) => { if (url.includes("purser-ops-test")) pings.push(String(init.body)); return new Response("{}"); },
  alerts: { email: { name: "fake", send: async (m) => { mails.push(m); return { ok: true, status: 200, retryable: false }; } } } });
const run = (days: number) => runPilotEnds(env(), at(days));
const closed = async (id = p.id) => (await c.env.sql.first<{ closed_at: string | null }>("SELECT closed_at FROM tenants WHERE id = ?", [id]))!.closed_at;
const requests = (id = p.id) => c.env.sql.all<{ id: string }>("SELECT id FROM pilot_next WHERE tenant_id = ?", [id]);
const dates = async () => (await closingOf(c.env.sql, p.id, c.clock.now))!.dates;
const answer = async (id: string) => c.req("POST", `/v1/admin/tenants/${p.id}/pilot/next/${id}/done`, { key: ADMIN_TOKEN, body: {} });

beforeEach(async () => {
  c = testCloud(); mails = []; pings = [];
  p = await c.tenant("firm-asks", { pilot: true }); q = await c.tenant("firm-quiet", { pilot: true }); t0 = c.clock.now.getTime();
  for (const [x, slug] of [[p, "asks"], [q, "quiet"]] as const) { await pilotWindow(c.env.sql, x.id, c.clock.now); await c.env.sql.run("UPDATE users SET email = ? WHERE tenant_id = ?", [`${slug}@firm.example`, x.id]); }
  await c.env.sql.run("UPDATE tenants SET language = 'en'", []);
});
afterEach(() => c.close());

describe("a request nobody answered", () => {
  it.each(["go_on", "talk"] as const)("(%s) keeps the company open and read-only past its closing day, with the request; a firm that asked nothing is closed that day", async (kind) => {
    await run(30);
    const id = await saveAsk(c.env.sql, p.id, p.owner, ask(kind), at(43));
    expect(await run(30 + CLOSE_DAYS)).toMatchObject({ closed: 1 });
    expect([await closed(), await closed(q.id) !== null]).toEqual([null, true]);
    expect(await requests()).toEqual([{ id }]);
    // Open to read, never to pay or to take something in.
    for (const what of ["intake", "pay", "practice"] as const) await expect(requireOpenPilot(c.env.sql, p.id, c.clock.now, what)).rejects.toMatchObject({ code: "pilot_ended" });
    expect(await dates()).toMatchObject({ phase: "over", waits: true, closes_on: on(30 + CLOSE_DAYS + WAIT_DAYS), latest_on: on(30 + CLOSE_DAYS + WAIT_DAYS), deletes_on: on(30 + CLOSE_DAYS + WAIT_DAYS + OFFBOARD_GRACE_DAYS) });
    expect(await run(30 + CLOSE_DAYS + WAIT_DAYS - 1)).toMatchObject({ closed: 0 });
    expect(await closed()).toBeNull();
  });

  it("asked at the very moment of the close, it wins: the check is in the write itself", async () => {
    await run(30);
    await saveAsk(c.env.sql, p.id, p.owner, ask(), at(44));
    expect(await offboardEndedPilot(c.env.sql, { tenantId: p.id, endedBefore: new Date(t0 + 30 * DAY).toISOString(), now: c.clock.now })).toBeNull();
    expect(await closed()).toBeNull(); expect(await requests()).toHaveLength(1);
  });

  it("at the upper limit the company is closed; the request stays for a person to answer until the data is deleted", async () => {
    await run(30);
    const id = await saveAsk(c.env.sql, p.id, p.owner, ask(), at(40)), limit = 30 + CLOSE_DAYS + WAIT_DAYS;
    await run(30 + CLOSE_DAYS); // the quiet firm goes on its own day
    expect(await run(limit)).toMatchObject({ closed: 1 });
    expect(await closed()).not.toBeNull(); expect(await requests()).toEqual([{ id }]);
    const x = (await pilotEnds(c.env.sql, at(limit + 1))).find((e) => e.tenant_id === p.id)!;
    expect(x).toMatchObject({ closed: true, todo: "answer_go_on", closes_on: on(limit), deletes_on: on(limit + OFFBOARD_GRACE_DAYS), requests: [{ contact: "+31 20 555 01 23" }] });
    expect(x.draft.text).toContain("Purser closed your account on"); expect(x.draft.text).not.toMatch(/If I hear nothing|in Purser, on Home/);
    // Answered, it leaves the list; and the purge takes it with the rest.
    expect((await answer(id)).json).toEqual({ done: true });
    expect((await pilotEnds(c.env.sql, c.clock.now)).map((e) => e.tenant_id)).not.toContain(p.id);
    await purgeExpired(c.env.sql, c.env.blobs, at(limit + OFFBOARD_GRACE_DAYS + 1));
    expect(await requests()).toEqual([]);
  });

  it("answered, the company still has days before it closes, on the day every page then says", async () => {
    await run(30);
    const id = await saveAsk(c.env.sql, p.id, p.owner, ask(), at(43));
    await run(50); at(50); expect((await answer(id)).status).toBe(200);
    expect(await dates()).toMatchObject({ waits: false, closes_on: on(50 + ANSWERED_DAYS) });
    expect(await run(50.1)).toMatchObject({ closed: 0 }); expect(await run(50 + ANSWERED_DAYS - 1)).toMatchObject({ closed: 0 });
    expect(await run(50 + ANSWERED_DAYS)).toMatchObject({ closed: 1 });
    // The answered request goes with the company's other contacts, as before.
    expect(await requests()).toEqual([]);
  });

  it("asked again and again, it never keeps the company past the same upper limit", async () => {
    await run(30);
    await c.env.sql.run("UPDATE company_modes SET pilot = 0 WHERE tenant_id = ?", [q.id]); // only this firm counts here
    for (let d = 40; d < 30 + CLOSE_DAYS + WAIT_DAYS; d += 20) { await answer((await saveAsk(c.env.sql, p.id, p.owner, ask(), at(d)))); await saveAsk(c.env.sql, p.id, p.owner, ask(), at(d + 1)); }
    expect((await dates()).closes_on).toBe(on(30 + CLOSE_DAYS + WAIT_DAYS));
    expect(await run(30 + CLOSE_DAYS + WAIT_DAYS)).toMatchObject({ closed: 1 });
  });
});

// 24 Dec 2026, a review: the refusals after the end sent a firm to the Pilot desk, and what it wrote there held nothing.
describe("a firm that goes on by another way than the form", () => {
  const signedIn = (x = p) => signIn(c, x === p ? "firm-asks" : x === q ? "firm-quiet" : "firm-plain", x.ownerPasskey);
  const note = async (body: object, key?: string) => c.req("POST", "/v1/feedback", { key: key ?? (await signedIn()), body });

  it("follows the words of the refusal: they lead to the page where a request counts, in both languages, and never to the desk", async () => {
    await run(30); at(31);
    const nl = new Function("L", `const NL=true;${NL_JS};return nx`)({ lang: "nl", x: NL_EXACT, p: NL_PATTERNS, data: {} }) as (s: string) => string;
    for (const what of ["intake", "pay", "practice"] as const) {
      const said = await requireOpenPilot(c.env.sql, p.id, c.clock.now, what).then(() => "", (e: Error) => e.message);
      expect(said).toContain(`open Home and press "${TODAY_WORDS.en.p_next_b}"`); expect(nl(said)).toContain(`open dan Start en druk op "${TODAY_WORDS.nl.p_next_b}"`);
      expect(said + nl(said)).not.toMatch(/desk/i);
    }
    // The same on the payment's page and on the pilot page, and the button is there also while the pilot still runs.
    for (const w of [OPS_WORDS.en.over_b, OPS_WORDS.nl.over_b, PILOT_WORDS.en.w_ended_days, PILOT_WORDS.nl.w_ended_days, PILOT_WORDS.en.w_ended_inv, PILOT_WORDS.nl.w_ended_inv, TODAY_WORDS.en.p_used, TODAY_WORDS.nl.p_used]) expect(w).not.toMatch(/desk/i);
    expect(OPS_WORDS.en.over_b).toContain(TODAY_WORDS.en.p_next_b); expect(OPS_WORDS.nl.over_b).toContain(TODAY_WORDS.nl.p_next_b);
    expect(TODAY_JS).toMatch(/p\.ended==='invoices'\)rows\.push\(.*link\('p_next_b','#\/closing'\)/); expect(PILOT_JS).toMatch(/w_ended_inv.*#\/closing/s);
    // And who takes that way is not closed on the ordinary day.
    expect((await c.req("POST", "/v1/pilot/next", { key: await signedIn(), body: ask() })).status).toBe(201);
    expect(await run(30 + CLOSE_DAYS)).toMatchObject({ closed: 1 }); expect(await closed()).toBeNull();
  });

  it.each([["a person", true], ["a key", false]] as const)("writes it in the Pilot desk after the end (%s): it waits for an answer like any request, and is not closed", async (_, person) => {
    await run(30); at(31);
    expect((await note({ text: "We want to go on with Purser. Can we have more time?", kind: "bug" }, person ? undefined : p.key)).status).toBe(201);
    expect(await dates()).toMatchObject({ waits: true, closes_on: on(30 + CLOSE_DAYS + WAIT_DAYS) });
    expect(await run(30 + CLOSE_DAYS)).toMatchObject({ closed: 1 }); // the quiet firm
    expect(await closed()).toBeNull();
    expect(await offboardEndedPilot(c.env.sql, { tenantId: p.id, endedBefore: new Date(t0 + 30 * DAY).toISOString(), now: c.clock.now })).toBeNull();
    // Max reads it with the requests, with the address the person signs in with; a key has none, and the list says so.
    const x = (await pilotEnds(c.env.sql, c.clock.now)).find((e) => e.tenant_id === p.id)!;
    expect(x).toMatchObject({ todo: "answer_desk", waits: true, requests: [{ kind: "desk", question: expect.stringContaining("We want to go on with Purser"), contact: person ? "asks@firm.example" : "" }] });
    expect(x.draft.text).toContain("You wrote to me in the Pilot desk."); expect(pings.length).toBeGreaterThan(0);
    // The company reads that it waits; answered, it has its days, and then it closes.
    expect((await c.req("GET", "/v1/pilot/closing", { key: await signedIn() })).json).toMatchObject({ waits: true, requests: [{ kind: "desk", answered: false }] });
    at(50); expect((await answer(x.requests[0]!.id)).status).toBe(200);
    expect(await run(50 + ANSWERED_DAYS - 1)).toMatchObject({ closed: 0 }); expect(await run(50 + ANSWERED_DAYS)).toMatchObject({ closed: 1 });
  });

  it("a note counts in the last week, once its invoices are used, and as a question at any time; any other note while the pilot runs holds nothing, nor does another firm's", async () => {
    at(10); await note({ text: "A button is grey", kind: "bug" }); await note({ text: "Nice" });
    expect(await requests()).toEqual([]);
    await note({ text: "Can we go on after this?", kind: "question" }); expect(await requests()).toHaveLength(1);
    await c.env.sql.run("UPDATE pilot_window SET invoice_limit = 0 WHERE tenant_id = ?", [p.id]);
    await note({ text: "More invoices, please", kind: "idea" }); expect(await requests()).toHaveLength(2);
    at(24); await note({ text: "We like it" }, await signedIn(q)); expect(await requests(q.id)).toHaveLength(1);
    const plain = await c.tenant("firm-plain"); await note({ text: "Hello", kind: "question" }, await signedIn(plain)); expect(await requests(plain.id)).toEqual([]);
  });

  it("notes never use up the form's requests of the day, and every open one can be ticked", async () => {
    await run(30); at(31);
    for (let i = 0; i < 12; i++) expect((await note({ text: `note ${i}` })).status).toBe(201);
    expect((await c.req("POST", "/v1/pilot/next", { key: await signedIn(), body: ask() })).status).toBe(201);
    for (let left = 13; left > 0; left--) {
      const x = (await pilotEnds(c.env.sql, c.clock.now)).find((e) => e.tenant_id === p.id)!, open = x.requests.filter((r) => !r.handled_at);
      expect(open.length).toBeGreaterThan(0); expect((await answer(open[0]!.id)).status).toBe(200);
    }
    expect(await dates()).toMatchObject({ waits: false });
  });
});

describe("the person who asked is erased", () => {
  it.each([["waiting", false], ["answered", true]] as const)("(%s) nothing of the person stays, and the company is not closed on the next run", async (_, done) => {
    await addPerson(c, "firm-asks", p.session, "owner", "Second Owner");
    await run(30);
    const id = await saveAsk(c.env.sql, p.id, p.owner, NextAsk.parse({ ...ask(), suits: "Tuesday", question: "Ask for Robin" }), at(43));
    at(60); if (done) await answer(id);
    const before = await dates();
    await eraseUser(c.env.sql, p.id, p.owner, "test", c.clock.now);
    expect(await dates()).toEqual(before);
    expect(await run(61)).toMatchObject({ closed: 1 }); expect(await closed()).toBeNull(); // only the quiet firm went
    const left = await c.env.sql.all<Record<string, unknown>>("SELECT * FROM pilot_next WHERE tenant_id = ?", [p.id]);
    expect(left).toEqual([expect.objectContaining({ id, contact: "", suits: "", question: "", by_user: "[erased]" })]);
    if (!done) {
      const x = (await pilotEnds(c.env.sql, c.clock.now)).find((e) => e.tenant_id === p.id)!;
      expect(x).toMatchObject({ waits: true, todo: "answer_go_on", requests: [{ contact: "" }] });
      expect((await answer(id)).status).toBe(200); expect(await dates()).toMatchObject({ waits: false, closes_on: on(61 + ANSWERED_DAYS) });
    }
  });
});

describe("what is said while it waits", () => {
  it("the notice of the end says the rule and the limit, and to a firm that already asked that it waits", async () => {
    await saveAsk(c.env.sql, p.id, p.owner, ask(), at(29));
    await run(30);
    const to = (x: string) => mails.find((m) => m.to.startsWith(x) && /ended on/.test(m.text))!.text, limit = on(30 + CLOSE_DAYS + WAIT_DAYS);
    expect(to("asks")).toContain(`Max still has to answer you. Until he does, Purser closes and deletes nothing, until ${limit} at the latest.`);
    expect(to("asks")).not.toContain(on(30 + CLOSE_DAYS));
    expect(to("quiet")).toContain(`Purser closes your company on ${on(30 + CLOSE_DAYS)}`);
    expect(to("quiet")).toContain(`If you ask to go on or to talk, Purser first waits for Max's answer, until ${limit} at the latest.`);
  });

  it("before the end the earliest day stands, and the limit is said beside it", async () => {
    await saveAsk(c.env.sql, p.id, p.owner, ask(), at(25));
    expect(await dates()).toMatchObject({ phase: "week", waits: true, closes_on: on(30 + CLOSE_DAYS), latest_on: on(30 + CLOSE_DAYS + WAIT_DAYS) });
  });

  it("the text to send names the day that follows its answer, never one that is already past", async () => {
    await run(30); await saveAsk(c.env.sql, p.id, p.owner, ask(), at(43)); at(60);
    const x = (await pilotEnds(c.env.sql, c.clock.now)).find((e) => e.tenant_id === p.id)!, d = new Date(t0 + (60 + ANSWERED_DAYS) * DAY);
    expect(x).toMatchObject({ waits: true, closed: false, todo: "answer_go_on" });
    expect(x.draft.text).toContain(`Purser closes your account on ${d.getUTCDate()} ${d.toLocaleString("en-GB", { month: "long", timeZone: "UTC" })} ${d.getUTCFullYear()}`);
  });

  it(`the platform's owner is told every ${REMIND_DAYS} days, once however many ask, with no word of the firm's; not once it is answered`, async () => {
    const id = await saveAsk(c.env.sql, p.id, p.owner, ask(), at(10)), two = await saveAsk(c.env.sql, p.id, p.owner, ask("talk"), at(10.1));
    await run(10 + REMIND_DAYS - 1); expect(pings).toEqual([]);
    await run(10.1 + REMIND_DAYS); expect(pings).toHaveLength(1);
    expect(pings[0]).toMatch(/^firm-asks: asked 3 days ago and still has no answer\./); expect(pings[0]).not.toMatch(/555|phone|more_time/);
    await run(10.2 + REMIND_DAYS); expect(pings).toHaveLength(1);
    await run(10.2 + 2 * REMIND_DAYS); expect(pings).toHaveLength(2);
    for (const x of [id, two]) await answer(x);
    await run(29); expect(pings).toHaveLength(2);
    await run(30); await saveAsk(c.env.sql, p.id, p.owner, ask(), at(43)); await run(47);
    expect(pings.at(-1)).toContain(`Purser keeps it open until ${on(30 + CLOSE_DAYS + WAIT_DAYS)} at the latest.`);
  });
});
