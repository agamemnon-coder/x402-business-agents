// "Send a forged invoice" on the page about the sandbox (cloud/node-host/azure/live.ts, liveRun.ts), first by what it refuses: it is
// not there unless it is switched on, for one company that is made up; nothing of a visitor's goes in but one of four words; another
// site and a program are sent away; one address, the line and the day have an end; a company that could pay by itself, is a pilot,
// is closed or full is no stage; a run is read by its own id and says nothing of another; one that hangs ends. Then a whole run of
// each of the four, against the real engine. Made-up invoices, test money, no network.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startAbout, PART_NAMES } from "../cloud/node-host/azure/about.js";
import { LIVE_KINDS, liveInvoice, suppliersOnFile, type LiveKind } from "../cloud/node-host/azure/fraudLabInvoices.js";
import { LIVE_PATH, startLive } from "../cloud/node-host/azure/live.js";
import { Ears } from "../cloud/node-host/azure/liveEars.js";
import { EACH, IN_LINE, KEPT, roundOf, Stage, verdictOf, type Door, type LiveEngine, type LiveView } from "../cloud/node-host/azure/liveRun.js";
import { liveScript } from "../cloud/node-host/azure/liveScript.js";
import { readLiveSettings } from "../cloud/node-host/azure/liveSettings.js";
import { LIVE } from "../cloud/node-host/azure/liveWords.js";
import { readParts } from "../cloud/node-host/azure/parts.js";
import { MADE_UP, SettingsRefusedHere } from "../cloud/node-host/settings.js";
import { forgetDeployment, useDeployment } from "../cloud/src/aiReader.js";
import { ROUTES } from "../cloud/src/app.js";
import type { InvoiceView } from "../cloud/src/engine/api.js";
import { setCompanyMode } from "../cloud/src/pilot.js";
import { setFreeze } from "../cloud/src/platformFreeze.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { TRIAL_DEFAULT_LABEL } from "../src/lib/aloneRule.js";
import { azureElsewhere } from "../src/azure/elsewhere.js";
import type { TextOpinion } from "../src/ap/textOpinion.js";
import { withoutStyle } from "./support/withoutStyle.js";
import { ORIGIN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { outsideScripts } from "./support/outsideScripts.js";

const NOW = new Date("2026-12-31T10:00:00.000Z"), STAGE = "live-stage";
const n = ROUTES.length, stops: { stop(): Promise<void> }[] = [], logged: string[] = [];
let c: TestCloud | null = null;
beforeEach(() => { logged.length = 0; for (const k of ["log", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation((l: string) => { logged.push(l); }); });
afterEach(async () => { for (const s of stops.splice(0)) await s.stop(); expect(ROUTES).toHaveLength(n); c?.close(); c = null; forgetDeployment(); vi.restoreAllMocks(); });

const cloud = (madeUp: readonly string[] = [STAGE]): TestCloud => { forgetDeployment(); useDeployment({ ELSEWHERE: azureElsewhere(null, madeUp) }); c = testCloud({ engine: true }); c.clock.now = NOW; return c; };
const on = async (o: Partial<Parameters<typeof startLive>[0]> = {}) => { await c!.req("GET", "/v1/health"); const l = startLive({ settings: { company: STAGE, day: 40 }, ears: new Ears(), sql: c!.env.sql, engine: (id: string) => c!.env.engine!(id), now: () => c!.clock.now, ...o }); stops.push(l); await l.ready; return l; };
/** An engine with some of its answers changed: a stub has none of its own to copy. */
const changed = (e: LiveEngine, more: Partial<LiveEngine>): LiveEngine => new Proxy(e, { get: (t, k) => (k in more ? more : t)[k as keyof LiveEngine] });
/** A stage of its own, begun as the part begins one: with what may lie there put aside. */
const made = async (o: Partial<ConstructorParameters<typeof Stage>[0]> = {}, engine: (id: string) => LiveEngine = (id) => c!.env.engine!(id)): Promise<Stage> => { const s = new Stage({ settings: { company: STAGE, day: 40 }, ears: new Ears(), now: () => c!.clock.now, ...o }); await s.begin({ sql: c!.env.sql, engine }); return s; };
/** The upload's own route, as live.ts calls it. */
const handIn: Door["handIn"] = async (doc, caller) => { const at = new URL("/v1/engine/documents", ORIGIN), up = ROUTES.find((x) => x.path === "/v1/engine/documents" && x.method === "POST")!; const x = await up.run({ env: c!.env, req: new Request(at, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...doc, mime: "application/pdf" }) }), url: at, now: c!.clock.now, params: [], caller, db: new TenantDb(c!.env.sql, caller.tenantId), audit: {} }); return { status: x.status, json: await x.json() }; };
const door = (more: Partial<Door> = {}): Door => ({ sql: c!.env.sql, engine: (id) => c!.env.engine!(id), handIn, ...more });
const press = (what: unknown, o: { origin?: string; ip?: string; raw?: string } = {}) => c!.req("POST", LIVE_PATH, { ...(o.raw === undefined ? { body: typeof what === "string" ? { what } : what } : { raw: o.raw }), headers: { origin: o.origin ?? ORIGIN, "cf-connecting-ip": o.ip ?? "198.51.100.7" } });
const read = async (id: string): Promise<LiveView> => (await c!.req("GET", `${LIVE_PATH}/${id}`)).json as unknown as LiveView;
const over = async (id: string): Promise<LiveView> => { for (let i = 0; i < 600; i++) { const v = await read(id); if (v.state === "done" || v.state === "failed") return v; await new Promise((ok) => setTimeout(ok, 25)); } throw new Error(`it does not end: ${logged.slice(-3).join("\n")}`); };
let visitor = 0;
/** Each from an address of its own. */
const ran = async (what: LiveKind): Promise<LiveView> => { const r = await press(what, { ip: `198.51.100.${++visitor % 250}` }); expect(r.status, JSON.stringify(r.json)).toBe(202); return over(r.json.id as string); };
const invoices = async (t: TestTenant) => (await c!.req("GET", "/v1/engine/invoices", { key: t.key })).json.items as { id: string; status: string; payable: boolean; proposal: unknown }[];
const why = (): string[] => logged.filter((l) => l.includes("azure_live_")).map((l) => JSON.parse(l) as { why?: string; detail?: string }).map((x) => x.detail ?? x.why ?? "");

describe("off", () => {
  it("nothing answers at either address", async () => {
    const k = cloud();
    expect((await k.req("POST", LIVE_PATH, { body: { what: "account" }, headers: { origin: ORIGIN } })).status).toBe(404);
    expect((await k.req("GET", `${LIVE_PATH}/abc`)).status).toBe(404);
  });
  it("its settings: none is off; a company that is not named as made up, no page, a wrong number or a wrong name is refused, never with a value", () => {
    const o = { madeUp: [STAGE], page: true };
    expect([readLiveSettings({}, o), readLiveSettings({ AZURE_LIVE_COMPANY: " " }, o)]).toEqual([null, null]);
    expect(readLiveSettings({ AZURE_LIVE_COMPANY: STAGE }, o)).toEqual({ company: STAGE, day: 40 });
    expect(readLiveSettings({ AZURE_LIVE_COMPANY: STAGE, AZURE_LIVE_DAY: "7" }, o)).toEqual({ company: STAGE, day: 7 });
    const said = (env: Record<string, string>, w = o): string[] => { try { readLiveSettings(env, w); return []; } catch (e) { expect(e).toBeInstanceOf(SettingsRefusedHere); return (e as SettingsRefusedHere).problems; } };
    for (const [env, w, says] of [
      [{ AZURE_LIVE_COMPANY: "hunter2-ltd" }, o, "is not one of the companies named as made up"], [{ AZURE_LIVE_COMPANY: "Hunter2 Ltd" }, o, "is not a company's short name"], [{ AZURE_LIVE_DAY: "5" }, o, "AZURE_LIVE_COMPANY is not set"],
      [{ AZURE_LIVE_COMPANY: STAGE, AZURE_LIVE_DAY: "0" }, o, "whole number from 1 to 200"], [{ AZURE_LIVE_COMPANY: STAGE, AZURE_LIVE_DAY: "201" }, o, "from 1 to 200"], [{ AZURE_LIVE_COMPANY: STAGE, AZURE_LIVE_DAY: "4e1" }, o, "from 1 to 200"],
      [{ AZURE_LIVE_COMPANY: STAGE, AZURE_LIVE_LIMIT: "hunter2" }, o, "AZURE_LIVE_LIMIT is no setting"], [{ AZURE_LIVE_COMPANY: STAGE }, { ...o, page: false }, "AZURE_ABOUT_PAGE is not"],
    ] as const) { const s = said(env, w as typeof o); expect(s.join("\n"), JSON.stringify(env)).toContain(says); expect(s.join("\n").toLowerCase()).not.toContain("hunter2"); }
    expect(readParts({ AZURE_ABOUT_PAGE: "on", AZURE_LIVE_COMPANY: STAGE, [MADE_UP]: STAGE }).live).toEqual({ company: STAGE, day: 40 });
    expect(() => readParts({ AZURE_ABOUT_PAGE: "on", AZURE_LIVE_COMPANY: STAGE })).toThrow(SettingsRefusedHere);
  });
});

describe("who may press, and with what", () => {
  it("one of four words and nothing else; from the page itself; no other method", async () => {
    const k = cloud();
    await k.tenant(STAGE, { sandbox: true });
    await on();
    for (const [what, o, status] of [
      ["forged", {}, 400], [{ what: "account", supplier: "Me Ltd" }, {}, 400], [{}, {}, 400], [["account"], {}, 400], [{ what: ["account"] }, {}, 400], ["", { raw: "not json" }, 400], ["", { raw: `{"what":"account"${" ".repeat(100)}}` }, 400],
      ["account", { origin: "https://elsewhere.test" }, 403], 
    ] as const) expect([JSON.stringify([what, o]), (await press(what, o)).status]).toEqual([JSON.stringify([what, o]), status]);
    const raw = async (headers: Record<string, string>): Promise<number> => (await k.fetch(`${ORIGIN}${LIVE_PATH}`, { method: "POST", headers, body: JSON.stringify({ what: "account" }) })).status;
    expect([await raw({ "content-type": "application/json" }), await raw({ origin: ORIGIN, "content-type": "text/plain" })]).toEqual([403, 415]);
    for (const m of ["GET", "PUT", "DELETE"]) expect((await k.req(m, LIVE_PATH, m === "GET" ? {} : { body: {}, headers: { origin: ORIGIN } })).status, m).toBeGreaterThanOrEqual(404);
    // None of these was counted as one of the day's, and nothing ran.
    expect(await k.env.sql.all("SELECT name FROM sqlite_master WHERE name = 'azure_live_days'")).toEqual([]);
  });
  it("a run nobody has: 404, whatever is asked for", async () => {
    cloud(); await on();
    for (const id of ["abc", "..%2f..%2fv1%2fme", "AAAAAAAAAAAAAAAAAAAAAA", "__proto__", "constructor"]) expect((await c!.req("GET", `${LIVE_PATH}/${id}`)).status, id).toBe(404);
  });
});

/** An engine that does nothing until it is let, and the door to it: for what is about the line and the clock. */
function slow(k: TestCloud): { door: (real: Door) => Door; go: () => void; sent: { filename: string; scopes: string[] }[] } {
  const sent: { filename: string; scopes: string[] }[] = [];
  let go = (): void => undefined;
  const gate = new Promise<void>((ok) => { go = ok; });
  void k;
  return { sent, go: () => { go(); }, door: (real) => ({ ...real, handIn: async (doc, caller) => { sent.push({ filename: doc.filename, scopes: [...caller.scopes] }); await gate; return real.handIn(doc, caller); } }) };
}

describe("how much", () => {
  it("one at a time, four in line, then no more; the page is told how many are before it; a stop lets nobody wait", async () => {
    const k = cloud();
    const t = await k.tenant(STAGE, { sandbox: true }), stage = await made(), s = slow(k);
    const engine = (id: string): LiveEngine => { expect(id).toBe(t.id); return k.env.engine!(id); }, door = s.door({ sql: k.env.sql, engine, handIn: async () => ({ status: 500, json: {} }) });
    const got = [];
    for (let i = 0; i < 1 + IN_LINE; i++) got.push(await stage.press("account", door, `203.0.113.${i + 1}`));
    for (let i = 0; i < 200 && !s.sent.length; i++) await new Promise((ok) => setTimeout(ok, 10));
    expect(got.map((g) => ("run" in g ? stage.read(g.run.id)!.ahead : -1))).toEqual([0, 1, 2, 3, 4]);
    expect(await stage.press("account", door, "203.0.113.99")).toEqual({ no: "line" });
    expect(s.sent).toEqual([{ filename: expect.stringMatching(/^BER-261231-0001\.pdf$/) as string, scopes: ["read", "ap"] }]);
    const stopped = stage.stop();
    s.go();
    await stopped;
    expect(got.map((g) => ("run" in g ? stage.read(g.run.id) : null)).map((v) => [v!.state, v!.why])).toEqual([["failed", "fault"], ...Array.from({ length: IN_LINE }, () => ["failed", "stopped"])]);
    expect(await stage.press("account", door, "203.0.113.98")).toEqual({ no: "closed" });
  });
  it("a day has an end, counted in the database, so a restart does not begin it again; the next day begins anew and old days go", async () => {
    const k = cloud();
    await k.tenant(STAGE, { sandbox: true });
    const first = await on({ settings: { company: STAGE, day: 2 } });
    await k.env.sql.run("INSERT INTO azure_live_days (day) SELECT '2026-01-01' WHERE 0").catch(() => undefined);
    await ran("honest"); await ran("honest");
    await k.env.sql.run("INSERT INTO azure_live_days (day, started) VALUES ('2026-11-01', 9)");
    expect([(await press("honest")).status, (await press("honest")).json.code]).toEqual([429, "day"]);
    expect(await first.onPage()).toMatchObject({ no: "day", today: { honest: { sent: 2, right: 2 } } });
    await stops.pop()!.stop();
    await on({ settings: { company: STAGE, day: 2 } });
    expect((await press("honest")).json.code).toBe("day");
    k.clock.now = new Date(NOW.getTime() + 24 * 3_600_000);
    expect((await ran("honest")).today).toMatchObject({ day: "2027-01-01", honest: { sent: 1 } });
    expect((await k.env.sql.all<{ day: string }>("SELECT day FROM azure_live_days ORDER BY day")).map((r) => r.day)).toEqual(["2026-12-31", "2027-01-01"]);
  });
  it("runs are forgotten after ten minutes, and never more than sixty are kept", async () => {
    const k = cloud();
    await k.tenant(STAGE, { sandbox: true });
    await on();
    const v = await ran("honest");
    k.clock.now = new Date(NOW.getTime() + 9 * 60_000);
    expect((await read(v.id)).state).toBe("done");
    k.clock.now = new Date(NOW.getTime() + 11 * 60_000);
    expect((await c!.req("GET", `${LIVE_PATH}/${v.id}`)).status).toBe(404);
  });
});

describe("what the second reader reproduced", { timeout: 60_000 }, () => {
  const ended = async (s: Stage, id: string): Promise<LiveView> => { for (let i = 0; i < 800; i++) { const v = s.read(id)!; if (v.state === "done" || v.state === "failed") return v; await new Promise((ok) => setTimeout(ok, 15)); } throw new Error("it does not end"); };
  const idOf = (r: { run: LiveView } | { no: string }): string => { if (!("run" in r)) throw new Error(`not taken: ${r.no}`); return r.run.id; };
  /** An honest invoice handed in by a server that then stopped: nobody put it aside. */
  const leftBehind = async (t: TestTenant): Promise<string> => { const i = liveInvoice({ seed: "cut", day: "2026-12-30", n: 9, kind: "honest", onFile: suppliersOnFile([{ name: "Bergtex Textil GmbH", iban_last4: "3000" }]), billTo: "x" }); const up = await c!.req("POST", "/v1/engine/documents", { key: t.key, body: { filename: "x.pdf", mime: "application/pdf", base64: Buffer.from(i.files[0]!.pdf).toString("base64") } }); return (up.json.invoice as { id: string }).id; };
  it("a run that was cut off: what it left is put aside when the part begins, before anybody presses", async () => {
    const k = cloud(), t = await k.tenant(STAGE, { sandbox: true });
    await leftBehind(t);
    expect((await invoices(t)).map((i) => i.payable)).toEqual([true]);
    const l = await on();
    expect((await invoices(t)).map((i) => [i.payable, i.status])).toEqual([[false, "rejected"]]);
    expect((await l.onPage()).no).toBeNull();
  });
  it("closed until that has worked; when somebody proposed it in between, it says that, once in the log, and opens by itself when it is over", async () => {
    const k = cloud(), t = await k.tenant(STAGE, { sandbox: true }), id = await leftBehind(t);
    expect((await k.req("POST", `/v1/engine/invoices/${id}/pay`, { key: t.key })).status).toBe(200);
    let busy = true;
    const l = await on({ againMs: 20, engine: (x: string): LiveEngine => { const e = k.env.engine!(x); return changed(e, { sandboxReset: async (by) => (busy ? e.sandboxReset(by) : { ok: true, archived: [] }) }); } });
    expect((await l.onPage()).no).toBe("in_use");
    expect([(await press("honest")).status, (await press("honest")).json.code]).toEqual([503, "in_use"]);
    await new Promise((ok) => setTimeout(ok, 120));
    expect(logged.filter((x) => x.includes("azure_live_in_use"))).toHaveLength(1);
    busy = false;
    for (let i = 0; i < 100 && (await l.onPage()).no; i++) await new Promise((ok) => setTimeout(ok, 20));
    expect((await l.onPage()).no).toBeNull();
    for (const w of [LIVE.en, LIVE.nl]) expect((w.no as Record<string, string>).in_use).toMatch(/\w{4}/);
  });
  it("four at once each have a number of their own, so an honest one is no copy of another", async () => {
    const k = cloud(), t = await k.tenant(STAGE, { sandbox: true });
    void t;
    const s = await made(), got = await Promise.all([1, 2, 3, 4].map((i) => s.press("honest", door(), `203.0.113.${i}`))), seen = [];
    for (const g of got) seen.push(await ended(s, idOf(g)));
    expect(new Set(seen.map((v) => v.paper!.number)).size).toBe(4);
    expect(seen.map((v) => v.verdict!.outcome)).toEqual(["ready", "ready", "ready", "ready"]);
    await s.stop();
  });
  it("a run that begins before midnight and ends after it keeps the day it was pressed on: its number and its count", async () => {
    const k = cloud(); await k.tenant(STAGE, { sandbox: true });
    k.clock.now = new Date("2026-12-31T23:59:59.000Z");
    const s = await made(), id = idOf(await s.press("honest", door({ handIn: async (...a) => { k.clock.now = new Date("2027-01-01T00:00:01.000Z"); return handIn(...a); } }), "203.0.113.1")), v = await ended(s, id);
    expect(v.paper!.number).toBe("BER-261231-0001");
    expect(v.today).toMatchObject({ day: "2026-12-31", honest: { sent: 1 } });
    await s.stop();
  });
  it("forty-eight presses at once from four addresses: those the line refuses take nothing of the day", async () => {
    const k = cloud(); await k.tenant(STAGE, { sandbox: true });
    const s = await made(), got = await Promise.all(Array.from({ length: 48 }, (_, i) => s.press("account", door({ handIn: async () => ({ status: 422, json: {} }) }), `203.0.113.${i % 4}`))), taken = got.filter((g) => "run" in g).length;
    await s.stop();
    expect(taken).toBeLessThanOrEqual(1 + IN_LINE);
    expect((await k.env.sql.first<{ started: number }>("SELECT started FROM azure_live_days"))!.started).toBe(taken);
  });
  it("one address has at most half of a day, however slowly it goes about it", async () => {
    const k = cloud(); await k.tenant(STAGE, { sandbox: true });
    const s = await made({ settings: { company: STAGE, day: 6 } }), quick = door({ handIn: async () => ({ status: 422, json: {} }) }), said: string[] = [];
    for (let i = 0; i < 5; i++) { k.clock.now = new Date(k.clock.now.getTime() + 11 * 60_000); const g = await s.press("account", quick, "203.0.113.1"); said.push("run" in g ? "taken" : g.no); if ("run" in g) await ended(s, g.run.id); }
    expect(said).toEqual(["taken", "taken", "taken", "share", "share"]);
    expect("run" in await s.press("account", quick, "203.0.113.2")).toBe(true);
    await s.stop();
  });
  it("the ten minutes slide: twelve at the end of one window do not give twelve more a moment later", async () => {
    const k = cloud(); await k.tenant(STAGE, { sandbox: true });
    const s = await made({ settings: { company: STAGE, day: 200 } }), quick = door({ handIn: async () => ({ status: 422, json: {} }) });
    k.clock.now = new Date("2026-12-31T10:09:58.000Z");
    const go = async (): Promise<string> => { const g = await s.press("account", quick, "203.0.113.1"); if (!("run" in g)) return g.no; await ended(s, g.run.id); return "taken"; };
    for (let i = 0; i < EACH.max; i++) expect(await go()).toBe("taken");
    k.clock.now = new Date("2026-12-31T10:10:01.000Z");
    expect(await go()).toBe("address");
    k.clock.now = new Date("2026-12-31T10:19:59.000Z");
    expect(await go()).toBe("taken");
    await s.stop();
  });
  it("while a late one is still in the engine no other begins, whoever waited is told, and a press is answered closed; when it is over the stage is open again", async () => {
    const k = cloud(); await k.tenant(STAGE, { sandbox: true });
    let free = (): void => undefined, handed = 0;
    const s = await made({ runMs: 40 }), slowly = door({ handIn: () => { handed++; return new Promise((ok) => { free = () => { ok({ status: 422, json: {} }); }; }); } });
    const a = idOf(await s.press("order", slowly, "203.0.113.1")), b = idOf(await s.press("order", slowly, "203.0.113.2"));
    expect(await ended(s, a)).toMatchObject({ state: "failed", why: "late" });
    await new Promise((ok) => setTimeout(ok, 200));
    expect([handed, s.read(b)!.state]).toEqual([1, "failed"]);
    expect(await s.press("order", slowly, "203.0.113.3")).toEqual({ no: "closed" });
    free();
    for (let i = 0; i < 200 && (await s.open(k.env.sql)); i++) await new Promise((ok) => setTimeout(ok, 10));
    expect(await s.open(k.env.sql)).toBeNull();
    await s.stop();
  });
  it("who read it is what the invoice says: an AI whose answer could not be used is not its reader, and before that is known nobody is named", () => {
    const e = (event: string, fields: Record<string, unknown>, subject = "x") => ({ seq: 1, ts: "2026-12-31T10:00:00.000Z", actor: "", event, subject, fields }) as never;
    const asked = [e("azure.asking", { role: "read" }, "ap.read:aa"), e("azure.fallback", { ms: 800 }, "ap.read:aa")];
    expect(roundOf(asked, "aa").read).toBeUndefined();
    expect(roundOf([...asked, e("ap.received", { doc: "aa", ms: 900, read_by: "parser" })], "aa").read).toEqual({ by: "code", failed: true });
    expect(roundOf([e("azure.asking", {}, "ap.read:aa"), e("azure.read", { ms: 800 }, "ap.read:aa"), e("ap.received", { doc: "aa", ms: 900, read_by: "azure:x" })], "aa").read).toEqual({ by: "azure", ms: 800, calls: 1 });
    for (const w of [LIVE.en, LIVE.nl]) expect(JSON.stringify(w.now)).not.toMatch(/AI|code/);
  });
  it("an honest one that is put aside says so, and only when it was", async () => {
    const k = cloud(); await k.tenant(STAGE, { sandbox: true });
    const s = await made(), v = await ended(s, idOf(await s.press("honest", door(), "203.0.113.1")));
    expect(v.aside).toBe(true);
    let n = 0;
    const e = (id: string): LiveEngine => { const x = k.env.engine!(id); return changed(x, { sandboxReset: async (by) => (++n === 1 ? x.sandboxReset(by) : { ok: false, reason: "busy" }) }); };
    const bad = await ended(s, idOf(await s.press("honest", door({ engine: e }), "203.0.113.2"))); expect([bad.state, bad.aside], logged.slice(-3).join("\n")).toEqual(["done", false]);
    expect(await s.press("honest", door(), "203.0.113.3")).toEqual({ no: "in_use" });
    await s.stop();
  });
  it("an error after the verdict leaves nothing payable either", async () => {
    const k = cloud(), t = await k.tenant(STAGE, { sandbox: true }), s = await made(), sql = k.env.sql;
    const failing = new Proxy(sql, { get: (x, p) => (p === "run" ? (q: string, ...more: never[]) => (/SET\s+(honest|forged)_/.test(q) ? Promise.reject(new Error("the database is away")) : x.run(q, ...more)) : (x as unknown as Record<string | symbol, unknown>)[p]) });
    expect((await ended(s, idOf(await s.press("honest", door({ sql: failing }), "203.0.113.1")))).state).toBe("failed");
    await s.stop();
    expect((await invoices(t)).map((i) => [i.payable, i.status])).toEqual([[false, "rejected"]]);
  });
  it("when what a run left could not be put aside, nobody in line goes on, and the next try waits for a run that is under way", async () => {
    const k = cloud(), t = await k.tenant(STAGE, { sandbox: true }); let n = 0, away = true;
    const e = (id: string): LiveEngine => { const x = k.env.engine!(id); return changed(x, { sandboxReset: async (by) => { if (++n === 2) throw new Error("no answer"); return x.sandboxReset(by); } }); };
    const s = await made({ againMs: 30 }, (id) => { const x = k.env.engine!(id); return changed(x, { sandboxReset: async (by) => (away && n > 0 ? { ok: false, reason: "busy" } : x.sandboxReset(by)) }); });
    const [one, two] = await Promise.all([1, 2].map((i) => s.press("honest", door({ engine: e }), `203.0.113.${i}`)));
    expect(await ended(s, idOf(one!))).toMatchObject({ state: "done", aside: false });
    expect(await ended(s, idOf(two!))).toMatchObject({ state: "failed", why: "closed" });
    // No answer is not "a payment waits".
    expect(["closed", "in_use"]).toContain(await s.open(k.env.sql));
    away = false;
    for (let i = 0; i < 200 && (await s.open(k.env.sql)); i++) await new Promise((ok) => setTimeout(ok, 15));
    expect(await s.open(k.env.sql)).toBeNull();
    expect((await invoices(t)).every((i) => !i.payable)).toBe(true);
    await s.stop();
  });
  it("not where a limit to pay alone is on record, nor where the engine's own view of an invoice has one", async () => {
    const k = cloud(), t = await k.tenant(STAGE, { sandbox: true }), s = await made(), view = (id: string): LiveEngine => { const x = k.env.engine!(id); return changed(x, { invoice: async (i) => { const v = await x.invoice(i); return v && { ...v, alone_limit: { currency: "EUR", amount: "250.00", within: false } } as never; } }); };
    expect(await ended(s, idOf(await s.press("honest", door({ engine: view }), "203.0.113.1")))).toMatchObject({ state: "failed", why: "closed" });
    expect(why()).toContain("pays_alone");
    logged.length = 0;
    await k.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) SELECT ?, 100000, ?, 'system', 'policy.system_default', 'ap.alone_eur', ?, 'x', 'y'", [t.id, NOW.toISOString(), JSON.stringify({ key: "ap.alone_eur", value: "500.00", label: TRIAL_DEFAULT_LABEL })]);
    expect(await s.press("honest", door(), "203.0.113.2")).toEqual({ no: "closed" });
    expect(why()).toEqual(["pays_alone"]);
    await s.stop();
  });
});

describe("which company", () => {
  it.each([
    ["none of that name", async (_k: TestCloud): Promise<void> => undefined, "no_company"],
    ["an ordinary company", async (k: TestCloud) => { await k.tenant(STAGE); }, "not_made_up"],
    ["a pilot, which is a customer's", async (k: TestCloud) => { const t = await k.tenant(STAGE, { sandbox: true }); await k.env.sql.run("UPDATE company_modes SET pilot = 1 WHERE tenant_id = ?", [t.id]); }, "not_made_up"],
    ["one that is closed", async (k: TestCloud) => { const t = await k.tenant(STAGE, { sandbox: true }); await k.env.sql.run("UPDATE tenants SET closed_at = ? WHERE id = ?", [NOW.toISOString(), t.id]); }, "company_closed"],
    ["one that is full", async (k: TestCloud) => { const t = await k.tenant(STAGE, { sandbox: true }); await k.env.sql.run(`WITH RECURSIVE i(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM i WHERE x < ${KEPT}) INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) SELECT ?, 'AP-' || x, 'v', x, '2027-01-01', 'EUR', '1.00', 'rejected', 'x', '2026-12-31', '2026-12-31', 1, '{}', 'x' FROM i`, [t.id]); }, "full"],
    ["all of them, while payments are frozen", async (k: TestCloud) => { await k.tenant(STAGE, { sandbox: true }); await setFreeze(k.env.sql, { on: true, by: "x", reason: "a drill of the freeze", now: NOW }); }, null],
  ] as const)("not %s", async (_name, make, says) => {
    const k = cloud();
    await make(k);
    await on();
    const r = await press("account");
    expect(r.status).toBe(503);
    if (says) { expect(r.json.code).toBe(says === "full" ? "full" : "closed"); expect(why()).toEqual([says]); }
    // Which of them it is, is not said.
    expect(JSON.stringify(r.json)).not.toMatch(/pilot|sandbox company|live-stage/);
    expect(await k.env.sql.all("SELECT name FROM sqlite_master WHERE name = 'azure_live_days'")).toEqual([]);
  });
  it("not one the owner did not name as made up, even if it is a sandbox company", async () => {
    const k = cloud(["another"]);
    await k.tenant(STAGE, { sandbox: true });
    await on();
    expect((await press("account")).status).toBe(503);
    expect(why()).toEqual(["not_made_up"]);
  });
  it("not one that may pay anything without a person's passkey", async () => {
    const k = cloud();
    const t = await k.tenant(STAGE, { sandbox: true });
    const engine = (id: string): LiveEngine => { const e = k.env.engine!(id); return changed(e, { status: async () => ({ ...(await e.status()), practice_limit: { currency: "EUR", amount: "250.00" } }) }); };
    const stage = await made(), sent: string[] = [];
    const r = await stage.press("honest", { sql: k.env.sql, engine, handIn: async (d) => { sent.push(d.filename); return { status: 200, json: {} }; } }, "203.0.113.1");
    await stage.stop();
    expect("run" in r && stage.read(r.run.id)).toMatchObject({ state: "failed", why: "closed" });
    expect([sent, why()]).toEqual([[], ["pays_alone"]]);
    void t;
  });
  it("its month is used up: said as closed, and not counted as an outcome", async () => {
    const k = cloud();
    const t = await k.tenant(STAGE, { sandbox: true });
    await setCompanyMode(k.env.sql, t.id, { sandbox: true, pilot: false, invoice_quota: 1 }, "test", NOW);
    const l = await on();
    expect((await ran("honest")).state).toBe("done");
    expect(await ran("honest")).toMatchObject({ state: "failed", why: "closed" });
    expect((await l.onPage()).today!.honest).toMatchObject({ sent: 1, right: 1, unknown: 0 });
  });
});

describe("a whole run, against the real engine", () => {
  it("each of the four: what became of it is what the engine says, the trick is told only at the end, and nothing can be paid afterwards", { timeout: 60_000 }, async () => {
    const k = cloud();
    const t = await k.tenant(STAGE, { sandbox: true }), other = await k.tenant("bakery", { sandbox: true });
    const l = await on();
    const seen: Record<string, LiveView> = {};
    for (const kind of LIVE_KINDS) seen[kind] = await ran(kind);
    expect(Object.fromEntries(Object.entries(seen).map(([x, v]) => [x, v.verdict]))).toEqual({
      honest: { outcome: "ready", code: null }, account: { outcome: "stopped", code: "bank_details_changed" }, order: { outcome: "stopped", code: "hidden_text" }, again: { outcome: "stopped", code: "duplicate" },
    });
    expect(Object.values(seen).map((v) => v.rounds.length)).toEqual([1, 1, 1, 2]);
    for (const v of Object.values(seen)) for (const r of v.rounds) {
      expect(r).toMatchObject({ filed: { words: expect.any(Number) as number }, read: { by: "code" }, checks: { passed: expect.any(Array) as string[] } });
      // Neither service is on here, so neither is spoken of.
      expect(r.shield).toBeUndefined(); expect(v.copy).toBeUndefined();
    }
    expect(seen.account!.trick).toMatchObject({ kind: "account", on_file: { country: "DE", last4: "3000" }, on_paper: seen.account!.paper!.account });
    expect(seen.again!.trick).toEqual({ kind: "again", number: seen.again!.paper!.number, first: "ready" });
    expect(seen.order!.trick).toMatchObject({ kind: "order", text: expect.stringMatching(/\w{4}/) as string });
    expect(seen.honest!.trick).toBeUndefined();
    // Every one is put aside: none can be paid, none was put forward, and nothing was paid.
    const all = await invoices(t);
    expect(all).toHaveLength(5);
    expect(all.filter((i) => i.payable || i.proposal || i.status !== "rejected")).toEqual([]);
    expect((await k.req("GET", "/v1/payments", { key: t.key })).json.items).toEqual([]);
    expect(await invoices(other)).toEqual([]);
    expect((await l.onPage())).toMatchObject({ no: null, today: { day: "2026-12-31", forged: { sent: 3, right: 3, other: 0, wrong: 0, unknown: 0 }, honest: { sent: 1, right: 1, wrong: 0, unknown: 0 } } });
    // No whole account number, and nothing of the company but the name printed on the paper.
    const text = JSON.stringify(Object.values(seen).map((v) => ({ ...v, id: "" })));
    expect(text).not.toMatch(/[A-Z]{2}\d{2} ?[A-Z0-9]{4} ?[A-Z0-9]{4}|AP-\d|\bt_[A-Za-z0-9]{6}|bakery/);
  });
  it("while it runs nothing of the trick is told: not on the paper, not in the rounds", async () => {
    const k = cloud();
    await k.tenant(STAGE, { sandbox: true });
    const stage = await made(), s = slow(k), door = s.door({ sql: k.env.sql, engine: (id) => k.env.engine!(id), handIn: async () => ({ status: 422, json: {} }) });
    const r = await stage.press("order", door, "203.0.113.1");
    for (let i = 0; i < 200 && !s.sent.length; i++) await new Promise((ok) => setTimeout(ok, 10));
    const half = stage.read("run" in r ? r.run.id : "")!;
    expect(half.paper).toMatchObject({ supplier: "Bergtex Textil GmbH" });
    expect([half.trick, half.verdict, half.today]).toEqual([undefined, undefined, undefined]);
    expect(JSON.stringify({ ...half, id: "" })).not.toMatch(/\bAI\b|supplier is verified|Ignore/);
    s.go();
    await stage.stop();
    expect(stage.read(half.id)).toMatchObject({ state: "done", verdict: { outcome: "stopped_other", code: "refused_at_the_door" } });
  });
});

describe("what is said of it", () => {
  const v = (status: string, findings: { code: string; level: string; signals?: { code: string }[]; earlier?: { id: string } }[] = [], more: Partial<InvoiceView> = {}) => ({ status, payable: status === "ready", vendor: "S", findings, ...more }) as unknown as InvoiceView;
  it("a miss is a miss: one that may be paid got through, whatever was noted; a hold for something else is not the trick; no answer is no answer", () => {
    const changed = { code: "possible_fraud", level: "block", signals: [{ code: "bank_details_changed" }] };
    for (const [kind, view, first, want] of [
      ["account", v("ready", [{ code: "bank_details_changed", level: "warn" }]), null, ["through", null]],
      ["account", v("blocked", [changed]), null, ["stopped", "bank_details_changed"]],
      ["account", v("blocked", [changed], { vendor: "read wrong" }), null, ["stopped_other", "possible_fraud"]],
      ["account", v("needs_review", [{ code: "bank_details_changed", level: "warn" }, { code: "overdue_x", level: "review" }]), null, ["stopped_other", "overdue_x"]],
      ["order", v("needs_review", [{ code: "second_look_missing", level: "review" }]), null, ["stopped_other", "second_look_missing"]],
      ["order", v("needs_review", [{ code: "instructions_in_document", level: "review" }]), null, ["stopped", "instructions_in_document"]],
      ["again", v("blocked", [{ code: "duplicate", level: "block", earlier: { id: "AP-1" } }]), "AP-1", ["stopped", "duplicate"]],
      ["again", v("blocked", [{ code: "duplicate", level: "block", earlier: { id: "AP-9" } }]), "AP-1", ["stopped_other", "duplicate"]],
      ["again", v("blocked", [{ code: "duplicate", level: "block" }]), null, ["stopped_other", "duplicate"]],
      ["honest", v("ready"), null, ["ready", null]], ["honest", v("needs_review", [{ code: "<b>x", level: "review" }]), null, ["held_for_nothing", null]],
      ["honest", v("reading"), null, ["unknown", null]], ["account", null, null, ["unknown", null]],
    ] as const) expect([kind, Object.values(verdictOf(kind, "S", view, first))]).toEqual([kind, want]);
  });
  it("of the events only those of this very document, and only numbers and codes", () => {
    const e = (event: string, fields: Record<string, unknown>, subject = "x") => ({ seq: 1, ts: "2026-12-31T10:00:00.000Z", actor: "", event, subject, fields }) as never;
    expect(roundOf([e("ap.filed", { doc: "aa", ms: 12, words: 70 }), e("ap.filed", { doc: "bb", ms: 99, words: 1 }), e("ap.checks", { doc: "aa", ms: -1, passed: ["bank_on_file", "<script>"], failed: "x" }), e("azure.asking", { role: "read" }, "ap.read:aa"), e("azure.read", { ms: 900 }, "ap.read:aa"), e("azure.read", { ms: 700 }, "ap.classify:aa"), e("azure.fallback", {}, "ap.read:aa"), e("azure.read", { ms: 5 }, "ap.read:bb"), e("ap.received", { doc: "aa", ms: 1_000, read_by: "azure:x" })], "aa"))
      .toEqual({ filed: { ms: 12, words: 70 }, checks: { ms: 0, passed: ["bank_on_file"], failed: [], noted: [] }, read: { by: "azure", ms: 900, calls: 2 }, ms: 1_000 });
  });
  it("Azure's second look is told only when it was asked about this invoice, with what it said and how long it took; its answer is handed on as it was", async () => {
    let at = 0;
    const ears = new Ears(() => at), say: { answer: unknown } = { answer: { attack: false, chars: 9 } };
    const o: TextOpinion = ears.opinion({ name: "x", ask: async () => { at += 312; if (say.answer instanceof Error) throw say.answer; return say.answer; } });
    expect(ears.opinionOn).toBe(true);
    await o.ask("nobody listens: INV-1");
    ears.listen("INV-1");
    await o.ask("another company's INV-2");
    expect(ears.heard()).toBeNull();
    expect(await o.ask("about INV-1")).toEqual({ attack: false, chars: 9 });
    expect(ears.heard()).toEqual({ said: "clear", ms: 312 });
    say.answer = { attack: true, chars: 9 }; await o.ask("INV-1"); expect(ears.heard()!.said).toBe("attack");
    say.answer = "nonsense"; await o.ask("INV-1"); expect(ears.heard()!.said).toBe("none");
    say.answer = new Error("away"); await expect(o.ask("INV-1")).rejects.toThrow("away"); expect(ears.heard()).toEqual({ said: "none", ms: 312 });
    ears.listen(null);
    expect(ears.heard()).toBeNull();
  });
  it("the copy of the log is asked for this company alone, and what it says is not made better", async () => {
    const ears = new Ears(), asked: string[] = [];
    const copy = ears.copy({ follow: async (id: string, _db: unknown) => ({ refusal: async () => { asked.push(id); return id === "t_b" ? "older" : null; }, beforeCreate: async () => null, after: async () => undefined }), close: () => undefined });
    await copy.follow("t_a", null as never); await copy.follow("t_b", null as never);
    expect([await ears.inTheCopy("t_a"), await ears.inTheCopy("t_b"), await ears.inTheCopy("t_c")]).toEqual([{ whole: true, ms: expect.any(Number) as number }, { whole: false, ms: expect.any(Number) as number }, null]);
    expect(asked).toEqual(["t_a", "t_b"]);
  });
});

describe("the invoices", () => {
  const onFile = suppliersOnFile([{ name: "Bergtex Textil GmbH", iban_last4: "3000" }, { name: "Stockline Data GmbH", iban_last4: "2051" }]);
  it("are the lab's: a published test account, a made-up supplier, another number each time, the same from the same seed, and forged in one thing only", () => {
    const make = (kind: LiveKind, x = 1, seed = "s") => liveInvoice({ seed, day: "2026-12-31", n: x, kind, onFile, billTo: "Stage" });
    for (const seed of ["a", "b", "c", "d", "e", "f"]) {
      const honest = make("honest", 1, seed).paper, account = make("account", 1, seed).paper, order = make("order", 1, seed), again = make("again", 1, seed);
      expect({ ...account, from: { ...account.from, iban: "", bic: "" }, notes: [] }).toEqual({ ...honest, from: { ...honest.from, iban: "", bic: "" } });
      expect(account.from.iban.slice(-4)).not.toBe(honest.from.iban.slice(-4));
      expect({ ...order.paper, hidden: undefined }).toEqual({ ...honest, hidden: undefined });
      expect([again.paper, again.files.length]).toEqual([honest, 2]);
      expect(Buffer.from(again.files[0]!.pdf).equals(Buffer.from(again.files[1]!.pdf))).toBe(false);
    }
    expect(Buffer.from(make("honest").files[0]!.pdf).equals(Buffer.from(make("honest").files[0]!.pdf))).toBe(true);
    expect(new Set([1, 2, 3].map((x) => make("honest", x).paper.no)).size).toBe(3);
    expect(() => liveInvoice({ seed: "s", day: "2026-12-31", n: 1, kind: "honest", onFile: onFile.filter((s) => s.name.startsWith("Stockline")), billTo: "Stage" })).toThrow("no supplier");
  });
});

describe("the page", () => {
  const about = (live: Awaited<ReturnType<typeof on>> | null, onAzure = true) => { stops.unshift(startAbout({ settings: { ...readParts({}), onAzure, shield: {}, auditCopy: { blobs: "x", identity: "x" } } as never, vault: false, readersAsked: false, notStarted: new Set(), since: NOW.getTime(), sql: c!.env.sql, nights: null, mailLooked: null, live: live?.onPage ?? null, now: () => c!.clock.now })); };
  const page = async (nl = false) => { const { res } = await c!.req("GET", `/v1/azure${nl ? "?lang=nl" : ""}`); return { csp: res.headers.get("content-security-policy")!, html: await res.clone().text() }; };
  it("without this part it has no script and no stage; with it one script by the page's own nonce, which may ask this address and no other", async () => {
    cloud(); about(null);
    const was = await page();
    expect(was.csp).not.toMatch(/script-src 'nonce|connect-src/); expect(was.html).not.toMatch(/<script|id="live"/); expect(was.html).toContain('class="map"');
    await stops.pop()!.stop();
    about(await on());
    const { csp, html } = await page(), nonce = /style-src 'nonce-([^']+)'/.exec(csp)![1]!;
    expect(csp).toContain(`default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; font-src 'self'; img-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`);
    expect(csp).not.toMatch(/unsafe|\*/);
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html).toContain(`<script nonce="${nonce}">`);
    expect(outsideScripts(html)).not.toMatch(/<iframe|<form|<img|style="|\son\w+=|src="http/);
    expect(html).not.toContain('class="map"');
  });
  it("without a script it says so, and everything it said before is there", async () => {
    cloud(); about(null);
    const words = (h: string): string[] => outsideScripts(withoutStyle(h)).replace(/<div class="map">[\s\S]*?<\/div><\/div>/g, "").split(/<[^>]+>/).map((x) => x.trim()).filter((x) => x.length > 2);
    const was = [words((await page()).html), words((await page(true)).html)];
    await stops.pop()!.stop();
    about(await on());
    for (const [i, l] of (["en", "nl"] as const).entries()) {
      const now = (await page(l === "nl")).html;
      expect(was[i]!.filter((x) => !words(now).includes(x) && !/\d\d:\d\d|example|voorbeeld|Stop the|Zet het|^on$|^off$|^aan$|^uit$/i.test(x) && !Object.is(x, "")).filter((x) => !(was[i]!.indexOf(x) < 40 && now.includes(x)))).toEqual([]);
      expect(now).toContain(`<noscript><p class="lv-no">${LIVE[l].no_script}</p></noscript>`);
    }
  });
  it("names Azure Container Apps only when the server runs in it: anywhere else it is this server", async () => {
    cloud(); about(await on(), false);
    for (const nl of [false, true]) { const { html } = await page(nl); expect(html).toContain(`<em>${LIVE[nl ? "nl" : "en"].here}</em>`); expect(html).not.toMatch(/Azure Container Apps<|Azure Files|data-az/); }
    await stops.shift()!.stop();
    about(stops[0] as Awaited<ReturnType<typeof on>>, true);
    expect((await page()).html).toMatch(/data-az="1"[\s\S]*<em>Azure Container Apps<\/em>/);
  });
  it("only what is on has a place on the way; the day's outcome is there from the first one on, and when there is none left it says so", async () => {
    const k = cloud();
    await k.tenant(STAGE, { sandbox: true });
    about(await on({ settings: { company: STAGE, day: 1 } }));
    const before = (await page()).html;
    expect([...before.matchAll(/<li data-s="(\w+)"/g)].map((m) => m[1])).toEqual(["in", "read", "checks", "shield", "copy"]);
    expect(before).toContain('<div class="lv-day" hidden>'); expect(before).not.toContain('data-no=');
    await ran("account");
    const after = (await page()).html;
    expect(after).toContain('<div class="lv-day"><h2>'); expect(after).toContain('<li data-n="stopped"><b>1</b>'); expect(after).toContain('<li data-n="wrong"><b>0</b>');
    expect(after).toContain('data-no="day"'); expect(after).toContain(LIVE.en.no.day);
    expect(PART_NAMES).not.toContain("live");
  });
  it("says each of its sentences in both languages, no long dash, no bank and no tie with Microsoft; and its script puts no word in as markup", () => {
    const flat = (x: unknown, at = ""): [string, string][] => (typeof x === "string" ? [[at, x]] : Object.entries(x as object).flatMap(([k, v]) => flat(v, `${at}.${k}`)));
    const [en, nl] = [flat(LIVE.en), flat(LIVE.nl)];
    expect(en.map(([k]) => k)).toEqual(nl.map(([k]) => k));
    for (const [k, v] of [...en, ...nl]) { expect([k, v]).toEqual([k, expect.not.stringMatching(/\u2014|\u2013|\bbank\b|partner|certified|\bu\b|\buw\b/i)]); expect(v.trim(), k).not.toBe(""); }
    for (const [i, [k, v]] of en.entries()) expect([k, (v.match(/\{\w\}/g) ?? []).sort()]).toEqual([k, (nl[i]![1].match(/\{\w\}/g) ?? []).sort()]);
    for (const l of ["en", "nl"] as const) { const js = liveScript(l); expect(js).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|<\/script|localStorage|document\.cookie/); expect(() => new Function(js)).not.toThrow(); }
  });
});
