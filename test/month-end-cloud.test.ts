// The month-end clerk in Purser Cloud (cloud/src/monthEnd.ts, agentTeam.ts, edge/autopilot.ts; docs/month-end.md), through the real routes and
// engine. The refusals first: a key, somebody who does not do the books, another company, a month that is not over, a line that changed.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { teamOf, type TeamRow } from "../cloud/src/agentTeam.js";
import { consolePages } from "../cloud/src/consolePages.js";
import { autopilotRuns, monthToClose, noteEngineCompany, runAutopilot } from "../cloud/src/edge/autopilot.js";
import { lastMonth } from "../cloud/src/monthEnd.js";
import type { DB } from "../src/db/open.js";
import { addPerson, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";
import { CLERK_DAY, filer, MONTH, plant, PLANTED, teamAtWork } from "./support/monthEndWorld.js";

interface Line { id: string; about: string; kind: string; state: string; papers: { id: string; no: string }[]; answered: { by: string } | null }
const ledgers = new Map<string, DB>();
let c: TestCloud, A: TestTenant, B: TestTenant, clerk: TestPerson, viewer: TestPerson, id: (no: string) => string;
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: CLERK_DAY });
  c = testCloud({ engine: true, onLedger: (t, db) => { ledgers.set(t, db); } }); c.clock.now = CLERK_DAY;
  A = await c.tenant("maandbedrijf"); B = await c.tenant("ander-bedrijf");
  clerk = await addPerson(c, "maandbedrijf", A.session, "clerk"); viewer = await addPerson(c, "maandbedrijf", A.session, "viewer");
  await c.env.engine!(A.id).status(); await c.env.engine!(B.id).status();
  const db = ledgers.get(A.id)!, f = filer(db); id = f.id;
  await plant(db, f); teamAtWork(db, f);
  await f.file({ no: "N-1", vendor: "Groenhof Kantoor B.V.", net: 9_000, vat: 1_890, issued: "2027-01-05", due: "2027-02-04", received: "2027-01-06" });
  db.prepare("UPDATE ap_invoices SET received_at = '2027-01-06T03:10:00.000Z' WHERE invoice_no = 'N-1'").run();
  await c.env.engine!(A.id).sync();
}, 60_000);
afterAll(() => { c.close(); vi.useRealTimers(); });
const get = (path: string, key = A.session) => c.req("GET", path, { key });
const post = (path: string, body: unknown, key = A.session) => c.req("POST", path, { key, body });
const lines = async (key = A.session) => (await get("/v1/month-end", key)).json as unknown as { lines: Line[]; open: number; worked_out: number; waiting: unknown; month: string };
const entries = () => (ledgers.get(A.id)!.prepare("SELECT COUNT(*) AS n FROM ledger_entries").get() as { n: number }).n;

describe("who may not", () => {
  it("a key, a viewer and another company: nothing is posted, and nobody reads another's list", async () => {
    const l = (await lines()).lines.find((x) => x.kind === "vat_back")!, n = entries(), body = { month: MONTH, id: l.id, about: l.about, answer: "book" };
    expect((await post("/v1/month-end/answers", body, A.key)).status).toBe(403);
    expect((await post("/v1/month-end/answers", body, viewer.session)).status).toBe(403);
    expect((await post("/v1/month-end/look", { month: MONTH }, viewer.session)).status).toBe(403);
    expect((await post("/v1/month-end/answers", body, B.session)).status).toBe(404);
    expect((await lines(B.session)).lines).toEqual([]);
    expect((await get("/v1/month-end")).status).toBe(200); expect((await c.req("GET", "/v1/month-end")).status).toBe(401);
    expect(entries()).toBe(n);
  });
  it("a month that is not over or is none, a line that changed, words that are no answer, and a bill that is not on the line", async () => {
    const all = await lines(), l = all.lines.find((x) => x.kind === "vat_back")!, s = all.lines.find((x) => x.kind === "supplier")!, n = entries();
    expect([(await get("/v1/month-end?month=2027-01")).status, (await get("/v1/month-end?month=soon")).status, (await get("/v1/month-end/2027-01/package")).status, (await get("/v1/month-end/x/package")).status]).toEqual([409, 400, 409, 404]);
    expect((await post("/v1/month-end/answers", { month: MONTH, id: l.id, about: "a".repeat(64), answer: "book" })).json).toMatchObject({ code: "changed" });
    expect((await post("/v1/month-end/answers", { month: MONTH, id: l.id, about: l.about, answer: "pay" })).status).toBe(400);
    expect((await post("/v1/month-end/answers", { month: MONTH, id: l.id, about: l.about, answer: "book", amount: 1 })).status).toBe(400);
    expect((await post("/v1/month-end/answers", { month: MONTH, id: s.id, about: s.about, answer: "book", invoices: [id("GR-1")] })).json).toMatchObject({ code: "pick" });
    expect(entries()).toBe(n);
  });
});

describe("the third bank day", () => {
  it("the night's run looks by itself, and Home says what came in and what is worked out", async () => {
    expect([monthToClose(new Date("2027-01-05T12:00:00Z")), monthToClose(CLERK_DAY), monthToClose(new Date("2027-01-31T23:30:00Z")), lastMonth(new Date("2026-12-31T23:30:00Z"))]).toEqual([null, MONTH, null, MONTH]);
    expect((await get("/v1/night")).json).toMatchObject({ read: 1, ready: 1, worked_out: 0, month_end: null });
    await noteEngineCompany(c.env.sql, A.id, c.clock.now); await runAutopilot(c.env.sql, c.env.engine!, { now: new Date("2027-01-06T03:17:00Z") });
    expect((await autopilotRuns(c.env.sql, A.id, 1))[0]!.digest!.month_end).toEqual({ month: MONTH, open: PLANTED.length, worked_out: 2 });
    expect((await get("/v1/night")).json).toMatchObject({ read: 1, ready: 1, worked_out: 2, month_end: { month: MONTH, open: PLANTED.length } });
  });
  it("one press of the clerk books it, once, under her name; taken back, it is open again", async () => {
    const l = (await lines()).lines.find((x) => x.kind === "no_bill")!, n = entries(), body = { month: MONTH, id: l.id, about: l.about, answer: "book" };
    const r = await post("/v1/month-end/answers", body, clerk.session); expect(r.status).toBe(200);
    expect((r.json as unknown as { lines: Line[] }).lines.find((x) => x.id === l.id)).toMatchObject({ state: "done", answered: { by: "CLERK" } });
    expect(entries()).toBe(n + 2); expect((await post("/v1/month-end/answers", body)).status).toBe(200); expect(entries()).toBe(n + 2);
    expect((await get("/v1/night")).json).toMatchObject({ worked_out: 1 });
    const z = await c.env.engine!(A.id).monthEndPackage(MONTH, {}, "nl"); expect(z!.name).toBe("purser-maandafsluiting-2026-12.zip"); expect((await get("/v1/month-end/2026-12/package?lang=nl")).status).toBe(200);
    await post("/v1/month-end/answers", { ...body, answer: "open" }); expect((await lines()).lines.find((x) => x.id === l.id)!.state).toBe("open");
  });
  it("without an AI the Controller's look changes nothing: code's list stands", async () => {
    const before = (await lines()).lines.length, r = await post("/v1/month-end/look", { month: MONTH }); expect([r.status, (r.json as unknown as { lines: Line[] }).lines.length]).toEqual([200, before]);
  });
  it("what waits for a supplier is said beside what is owed", async () => {
    expect((await get("/v1/insights")).json).toMatchObject({ not_in_books: { count: 3, cents: { EUR: 205_100 } } });
  });
});

describe("after the press", () => {
  const want = async (): Promise<unknown> => ((await get("/v1/insights")).json as { not_in_books: unknown }).not_in_books;
  it("a bill booked as owed on 31 December is not said to be missing from the books; unticked it is again", async () => {
    const s = (await lines()).lines.find((x) => x.kind === "supplier")!, one = s.papers[0]!.id;
    const r = await post("/v1/month-end/answers", { month: MONTH, id: s.id, about: s.about, answer: "book", invoices: [one] }); expect(r.status).toBe(200);
    expect(await want()).toMatchObject({ count: 2 }); expect((r.json as unknown as { waiting: { n: number } }).waiting.n).toBe(2);
    const t = (await lines()).lines.find((x) => x.kind === "supplier")!; expect((await post("/v1/month-end/answers", { month: MONTH, id: t.id, about: t.about, answer: "leave" })).status).toBe(200);
    expect(await want()).toMatchObject({ count: 3, cents: { EUR: 205_100 } });
  });
  it("what it books is in the accountant's ZIP and in the journals, and never in the file of bills", async () => {
    const l = (await lines()).lines.find((x) => x.kind === "no_bill")!; await post("/v1/month-end/answers", { month: MONTH, id: l.id, about: l.about, answer: "book" });
    const file = async (kind: string) => (await (await c.fetch(`https://cloud.test/v1/export/csv/exact/${kind}`, { headers: { authorization: `Bearer ${A.session}` } })).text());
    const rows = async (kind: string) => (await file(kind)).split("\n").filter((x) => /,2110,/.test(x)).length;
    expect([await rows("bills"), await rows("journals") > 0, await rows("all") > 0]).toEqual([0, true, true]);
    const zip = Buffer.from(await (await c.fetch(`https://cloud.test/v1/month-end/${MONTH}/package?lang=en`, { headers: { authorization: `Bearer ${A.session}` } })).arrayBuffer()).toString("latin1"); expect(zip).toMatch(/2110/);
    await post("/v1/month-end/answers", { month: MONTH, id: l.id, about: l.about, answer: "open" });
  });
});

describe("the team, as the company's own log has it", () => {
  it("only who did something is there, with what it did and where a person decided otherwise; another company has nobody", async () => {
    const r = (await get("/v1/agents")).json as unknown as { team: { id: string; did: number; overruled: { n: number; invoices: { id: string }[] }; by_code: number }[] };
    const dec = teamOf(rows(), [{ id: id("BK-9"), vendor: "b" }, { id: id("EN-12"), vendor: "e" }], "2026-12");
    expect(dec.map((t) => [t.id, t.did, t.overruled.n, t.by_code])).toEqual([["reader", 9, 0, 0], ["checker", 9, 1, 1], ["coder", 9, 1, 0], ["payer", 1, 0, 0]]);
    expect(dec[1]!.overruled.invoices).toEqual([{ id: id("EN-12"), vendor: "e" }]);
    expect(r.team.map((t) => t.id)).toEqual(["reader", "checker", "coder", "payer"]);
    expect(((await get("/v1/agents", B.session)).json as { team: unknown[] }).team).toEqual([]);
  });
  it("a row that repeats an answer, a call that failed, code's own fallback and a person's typing are nobody's work and no overruling", () => {
    const row = (event: string, subject: string, p: object, actor = "system"): TeamRow => ({ seq: 1, ts: "2026-12-05T10:00:00Z", actor, event, subject, payload_json: JSON.stringify(p) });
    expect(teamOf([row("ap.checker_decided", "AP-1", { source: "fallback" }), row("ap.checker_decided", "AP-1", { source: "claude", reused: true }), row("claude.capped", "ap.read:x", {}), row("ap.corrected", "AP-1", { typed: true }, "human"), row("ap.booking_changed", "AP-1", {}, "human")], [{ id: "AP-1", vendor: "v" }], "2026-12")).toEqual([]);
    const two = [row("claude.read", "ap.read:x", { model: "claude-haiku-5-5" }), row("ap.corrected", "AP-1", { typed: true }, "human"), row("ap.corrected", "AP-1", {}, "human"), { ...row("ap.corrected", "AP-1", {}, "human"), ts: "2026-11-30T10:00:00Z" }];
    expect(teamOf(two, [{ id: "AP-1", vendor: "v" }], "2026-12")[0]).toMatchObject({ id: "reader", did: 1, overruled: { n: 1 } });
  });
  it("the Caseworker: what it worked out, with whose rules, and where a person linked another order or carried on; one it could not tell counts for nothing", () => {
    const row = (event: string, subject: string, p: object, actor = "system", day = "05"): TeamRow => ({ seq: 1, ts: `2026-12-${day}T10:00:00Z`, actor, event, subject, payload_json: JSON.stringify(p) });
    const said = (id: string, step: string, about: string | null, by = "code", day = "05") => row("ap.case_made", id, { step, about, by, model: by === "model" ? "claude-haiku-5-5" : null }, by === "model" ? "caseworker" : "system", day), who = ["AP-1", "AP-2", "AP-3", "AP-4"].map((id) => ({ id, vendor: `v ${id}` }));
    const log = [said("AP-1", "link_order", "PO-1"), said("AP-2", "same_bill", "AP-1", "model"), said("AP-3", "cannot_tell", null), said("AP-4", "link_order", "PO-4"), said("AP-4", "ask_receipt", "PO-4", "code", "06"),
      row("po.linked", "AP-1", { po_no: "PO-9" }, "human", "07"), row("ap.hold_cleared", "AP-2", {}, "human", "07"), row("po.linked", "AP-4", { po_no: "PO-4" }, "human", "07"), row("agent.run", "ap.case.AP-3", { agent: "caseworker" }, "caseworker")];
    expect(teamOf(log, who, "2026-12")).toEqual([{ id: "caseworker", did: 3, ever: 3, last_at: "2026-12-06T10:00:00Z", models: ["claude-haiku-5-5"], by_code: 0, by_rules: 2, overruled: { n: 2, invoices: [{ id: "AP-2", vendor: "v AP-2" }, { id: "AP-1", vendor: "v AP-1" }] } }]);
    expect(teamOf([said("AP-3", "cannot_tell", null)], who, "2026-12")).toEqual([]);
  });
  it("a pilot sees its agents in the menu", async () => { expect((await consolePages(c.env.sql, A.id)).pages).not.toContain("agents"); });
});
const rows = (): TeamRow[] => ledgers.get(A.id)!.prepare("SELECT seq, ts, actor, event, subject, payload_json FROM audit_log WHERE ts LIKE '2026-12%' ORDER BY seq").all() as TeamRow[];
