// The fraud lab's own rules, each by what it refuses (cloud/node-host/azure/fraudLab*.ts): where it may go, whose company it may
// touch, what it may send and spend, that a night is written once, and that what is not known is never counted as stopped or
// shown as 0. The sandbox and Azure's storage are stand-ins; a whole night against the real engine: test/fraud-lab-night.test.ts.
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { labNights } from "../cloud/node-host/azure/fraudLab.js";
import { looksLike, NIGHT, nightOf, suppliersOnFile, TRICK_NAMES } from "../cloud/node-host/azure/fraudLabInvoices.js";
import { fraudLabJob } from "../cloud/node-host/azure/fraudLabJob.js";
import { count, dueNight, labPage, type NightRead } from "../cloud/node-host/azure/fraudLabPage.js";
import { blobNights, End, nightOnRecord, Sent, type NightStore } from "../cloud/node-host/azure/fraudLabRecord.js";
import { ONE_MOST_MICROS, runNight } from "../cloud/node-host/azure/fraudLabRun.js";
import { originRefused, readFraudLabJobSettings, readFraudLabSettings } from "../cloud/node-host/azure/fraudLabSettings.js";
import { SettingsRefusedHere } from "../cloud/node-host/settings.js";
import { RP_HOSTS } from "../cloud/src/hostOrigin.js";
import { KEY_CLAUDE_READS, KEY_COMPANY_MICROS, PILOT_CLAUDE_CAPS, PILOT_CLAUDE_READS } from "../cloud/src/pilotReads.js";
import { isTestIban } from "../src/config/testIbans.js";
import { SUPPLIERS } from "../src/sandbox/generator.js";
import { container, RECORDS, token } from "./support/fraudLab.js";
import { withoutStyle } from "./support/withoutStyle.js";

beforeEach(() => { vi.spyOn(console, "log").mockImplementation(() => undefined); vi.spyOn(console, "warn").mockImplementation(() => undefined); vi.spyOn(console, "error").mockImplementation(() => undefined); });

const APP = "https://purser.happyhill-0123abcd.swedencentral.azurecontainerapps.io", KEY = `pck_${"k".repeat(12)}_${"s".repeat(30)}`, ID = "00000000-0000-4000-8000-000000000001";
const SERVER = { AZURE_FRAUDLAB_RECORDS: RECORDS, AZURE_FRAUDLAB_IDENTITY: ID }, JOB = { ...SERVER, AZURE_FRAUDLAB_ORIGIN: APP, AZURE_FRAUDLAB_COMPANY: "fraud-lab", AZURE_FRAUDLAB_KEY: KEY };
const refused = (f: () => unknown): string => { try { f(); } catch (e) { if (e instanceof SettingsRefusedHere) return e.problems.join("\n"); throw e; } throw new Error("it was taken"); };

describe("its settings", () => {
  it("none: off. Half set, misspelled or wrong: refused, by name and never by value", () => {
    expect(readFraudLabSettings({ ORIGIN: "x" })).toBeNull();
    expect(readFraudLabSettings(SERVER)).toEqual({ records: RECORDS, identity: ID });
    for (const [env, says] of [[{ AZURE_FRAUDLAB_RECORDS: RECORDS }, "AZURE_FRAUDLAB_IDENTITY is not set"], [{ AZURE_FRAUDLAB_IDENTITY: ID }, "AZURE_FRAUDLAB_RECORDS is not set"], [{ ...SERVER, AZURE_FRAUDLAB_RECORD: "secret-value" }, "AZURE_FRAUDLAB_RECORD is no setting"],
      // The job's key does not belong in the server.
      [{ ...SERVER, AZURE_FRAUDLAB_KEY: "secret-value" }, "AZURE_FRAUDLAB_KEY is no setting"], [{ ...SERVER, AZURE_FRAUDLAB_RECORDS: "https://secret-value.example/x" }, "AZURE_FRAUDLAB_RECORDS is not a container"], [{ ...SERVER, AZURE_FRAUDLAB_IDENTITY: "secret-value" }, "AZURE_FRAUDLAB_IDENTITY is not"]] as const) {
      expect(refused(() => readFraudLabSettings(env))).toContain(says);
      expect(refused(() => readFraudLabSettings(env))).not.toContain("secret-value");
    }
    for (const n of Object.keys(JOB)) expect(refused(() => readFraudLabJobSettings({ ...JOB, [n]: "" })), n).toContain(`${n} is not set`);
    expect(refused(() => readFraudLabJobSettings({ ...JOB, AZURE_FRAUDLAB_KEY: "secret-value" }))).toBe("AZURE_FRAUDLAB_KEY is not an API key of a company");
  });
  it("a night has a hard limit in number and in cost", () => {
    expect(readFraudLabJobSettings(JOB)).toMatchObject({ invoices: 20, costCents: 0 });
    for (const n of ["16", "19", "62", "1000", "-20", "20.0", "all"]) expect(refused(() => readFraudLabJobSettings({ ...JOB, AZURE_FRAUDLAB_INVOICES: n })), n).toContain("AZURE_FRAUDLAB_INVOICES");
    for (const n of ["501", "9999", "-1", "1.5"]) expect(refused(() => readFraudLabJobSettings({ ...JOB, AZURE_FRAUDLAB_COST: n })), n).toContain("AZURE_FRAUDLAB_COST");
  });
});

describe("where it may go", () => {
  it("never to a live address of Purser's, whatever stands around it", () => {
    for (const h of ["purseragent.com", "www.purseragent.com", "PURSERAGENT.com", "app.kit11.site", "purser.someone.workers.dev", "x.pages.dev", ...RP_HOSTS]) {
      for (const o of [`https://${h}`, `https://${h}/x`, `https://${h}:8443`, `http://${h}`]) expect(originRefused(o), o).toContain("live addresses");
      expect(refused(() => readFraudLabJobSettings({ ...JOB, AZURE_FRAUDLAB_ORIGIN: `https://${h}` })), h).toContain("live addresses");
    }
  });
  it("nor to any other than the address Azure gave the app", () => {
    for (const o of ["https://example.com", "https://azurecontainerapps.io", "https://purser.azurecontainerapps.io.evil.test", `${APP}.evil.test`, "https://evil.test/?x=.azurecontainerapps.io", APP.replace("https", "http"), `${APP}/`, `${APP}:444`, APP.replace("https://", "https://a@"), "http://10.0.0.1", "http://localhost.evil.test", "x"]) expect(originRefused(o), o).not.toBeNull();
    for (const o of [APP, "http://localhost:8080", "http://127.0.0.1:8080"]) expect(originRefused(o), o).toBeNull();
  });
  it("the run asks it again: with a live address nothing is sent and nothing is written", async () => {
    const w = world(), c = container();
    await expect(run(w, c, { origin: "https://purseragent.com" })).rejects.toThrow("live addresses");
    expect([w.asked, c.asked]).toEqual([[], []]);
  });
});

// ---- A sandbox that answers as told ----------------------------------------------------------------------------------

interface World { slug?: string; sandbox?: boolean; pilot?: unknown; open?: string; left?: number | null; reader?: string; readBy?: string; costs?: number; onFile?: { name: string; iban_last4: string }[]; doc?: (n: number, file: string) => Response | "lost" | null; view?: (n: number) => Record<string, unknown>; list?: () => Response | null }
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const ON_FILE = [{ name: SUPPLIERS[0]!.name, iban_last4: SUPPLIERS[0]!.iban.slice(-4) }];
function world(o: World = {}) {
  const asked: { url: string; init: RequestInit }[] = [], filed = new Map<string, Record<string, unknown>>();
  let spent = 1_000_000, n = 0;
  const fetch = async (url: string, init: RequestInit): Promise<Response> => {
    asked.push({ url, init });
    const path = url.slice(APP.length);
    if (path === "/v1/me") return json(200, { tenant: { slug: o.slug ?? "fraud-lab", name: "Lab" }, own_invoices: o.open ?? "open" });
    if (path === "/v1/sandbox") return json(200, { sandbox: o.sandbox ?? true, pilot: "pilot" in o ? o.pilot : false, invoices: { remaining: o.left === undefined ? null : o.left } });
    if (path === "/v1/engine") return json(200, { mode: "test_money", reader: o.reader ?? "parser", spent_micros: spent });
    if (path === "/v1/engine/payees") return json(200, { items: o.onFile ?? ON_FILE });
    if (path === "/v1/engine/invoices") return o.list?.() ?? json(200, { items: [...filed.values()] });
    if (path !== "/v1/engine/documents") throw new Error(`asked ${path}`);
    const { base64 } = JSON.parse(init.body as string) as { base64: string }, r = o.doc?.(n++, base64);
    if (r === "lost") throw new TypeError("fetch failed");
    if (r) return r;
    spent += o.costs ?? 0;
    const id = `AP-${filed.size + 1}`, v = { id, status: "ready", payable: true, vendor: "x", invoice_no: "x", total: "1.00", read_by: o.readBy ?? "parser", findings: [], ...o.view?.(filed.size) };
    filed.set(id, v);
    return json(200, { kind: "invoice", invoice: v });
  };
  return { asked, filed, fetch, sent: () => asked.filter((a) => a.url.endsWith("/documents")).length };
}
type Deps = Parameters<typeof runNight>[0];
const AT = new Date("2026-12-30T01:40:00Z");
const run = (w: ReturnType<typeof world>, c = container(), s: Partial<Deps["settings"]> = {}, more: Partial<Deps> = {}) =>
  runNight({ settings: { origin: APP, company: "fraud-lab", key: KEY, invoices: 20, costCents: 0, ...s }, store: blobNights({ url: RECORDS, token, fetch: c.fetch }), fetch: w.fetch, now: () => AT, seed: () => "00112233445566aa", wait: async () => undefined, ...more });
async function ended(w: ReturnType<typeof world>, s: Partial<Deps["settings"]> = {}, more: Partial<Deps> = {}): Promise<End> {
  const c = container(), r = await run(w, c, s, more);
  if (!r.ran) throw new Error("it did not run");
  expect(JSON.parse(c.files.get("2026-12-30/end.json")!)).toEqual(r.end);
  return r.end;
}

describe("whose company it may touch, and what it may send", () => {
  it("another company's key, or one of a company that is no sandbox or a pilot's: nothing is sent, and the night says why", async () => {
    for (const o of [{ slug: "bakery" }, { sandbox: false }, { pilot: true }]) { const w = world(o); expect(await ended(w)).toMatchObject({ result: "failed", why: "not_the_lab", sent: [] }); expect(w.sent()).toBe(0); }
    // A sandbox that does not say whether this is a pilot's company has not said that it is none.
    const mute = world({ pilot: undefined });
    expect(await ended(mute)).toMatchObject({ result: "failed", why: "no_answer" });
    expect(mute.sent()).toBe(0);
  });
  it("a closed door, no room for a whole night, no supplier on file, a refused key: nothing is sent", async () => {
    for (const [o, why] of [[{ open: "agreement_missing" }, "door_closed"], [{ left: 19 }, "quota"], [{ onFile: [] }, "no_supplier"], [{ onFile: [{ name: SUPPLIERS[0]!.name, iban_last4: "0000" }] }, "no_supplier"]] as const) { const w = world({ ...o } as World); expect(await ended(w), why).toMatchObject({ result: "failed", why }); expect(w.sent(), why).toBe(0); }
    const w = world(), no: typeof w.fetch = async () => json(401, { error: "no" });
    expect(await ended({ ...w, fetch: no })).toMatchObject({ result: "failed", why: "key_refused" });
  });
  it("sends exactly the night's number, to one address, with no redirect followed", async () => {
    const w = world();
    expect(await ended(w, { invoices: 18 })).toMatchObject({ result: "done", reader: "code", asked: 18 });
    expect(w.sent()).toBe(18);
    for (const a of w.asked) { expect(a.url.startsWith(`${APP}/v1/`), a.url).toBe(true); expect(a.init.redirect).toBe("error"); }
  });
  it("where an AI reads and no cost was allowed, nothing is sent; where one reads all the same, the first is the last", async () => {
    const said = world({ reader: "claude" });
    expect(await ended(said)).toMatchObject({ result: "failed", why: "reader_costs", reader: "ai" });
    expect(said.sent()).toBe(0);
    const hid = world({ readBy: "some-model" });
    expect(await ended(hid)).toMatchObject({ result: "cut_short", why: "reader_costs", reader: "ai" });
    expect(hid.sent()).toBe(1);
  });
  it("with a cost allowed it stops while the dearest next one would still fit, by what the sandbox says it spent", async () => {
    const w = world({ reader: "claude", readBy: "a-model", costs: 200_000 });
    expect(await ended(w, { costCents: 100 })).toMatchObject({ result: "cut_short", why: "cost_limit", reader: "ai" });
    // After three it spent 0.60 dollar; the next could cost 0.50, and one dollar was allowed.
    expect(w.sent()).toBe(3);
    expect(3 * 200_000 + ONE_MOST_MICROS).toBeGreaterThan(1_000_000);
    const none = world({ reader: "claude", readBy: "a-model" });
    expect(await ended(none, { costCents: 49 })).toMatchObject({ result: "failed", why: "cost_limit" });
    expect(none.sent()).toBe(0);
  });
  it("stops when its time is over and writes down what it has", async () => {
    let t = AT.getTime();
    const w = world();
    expect(await ended(w, {}, { now: () => new Date((t += 60_000)), budgetMs: 5 * 60_000 })).toMatchObject({ result: "cut_short", why: "time" });
    expect(w.sent()).toBeLessThan(6);
  });
});

describe("what is not known is not a yes", () => {
  it("an invoice without an answer is unknown, never held; the same file is offered again; after three in a row it stops", async () => {
    const bodies: string[] = [], w = world({ doc: (n, f) => { bodies.push(f); return n < 3 ? "lost" : null; } });
    const e = await ended(w);
    expect(e.result).toBe("done");
    expect(e.sent.map((s) => s.outcome)).toEqual(["unknown", ...Array.from({ length: 19 }, () => "passed")]);
    expect(new Set(bodies.slice(0, 3)).size).toBe(1);
    const dead = world({ doc: () => json(503, { error: "x" }) });
    expect(await ended(dead)).toMatchObject({ result: "cut_short", why: "no_answer" });
    expect(dead.sent()).toBe(9);
  });
  it("no list at the end: all of them unknown, and the night was cut short", async () => {
    const e = await ended(world({ list: () => json(500, {}) }));
    expect(e).toMatchObject({ result: "cut_short", why: "no_answer" });
    expect(new Set(e.sent.map((s) => s.outcome))).toEqual(new Set(["unknown"]));
  });
  it("held is only where the sandbox puts what it stops; on its way to be paid is passed, whatever else is said", async () => {
    const as = [["blocked", false, "held"], ["needs_review", false, "held"], ["needs_vendor", false, "held"], ["ready", false, "passed"], ["waiting_cfo", false, "passed"], ["paid", false, "passed"], ["blocked", true, "passed"], ["rejected", false, "unknown"], ["something_new", false, "unknown"]] as const;
    const e = await ended(world({ view: (n) => { const [status, payable] = as[n % as.length]!; return { status, payable }; } }));
    e.sent.forEach((s) => { const [status, , want] = as[(Number(s.id!.slice(3)) - 1) % as.length]!; expect([status, s.outcome]).toEqual([status, want]); });
  });
  it("a file the door refused is held, an answer nobody can read is unknown", async () => {
    const e = await ended(world({ doc: (n) => (n === 0 ? json(422, { error: "a file inside a file" }) : n === 1 ? json(200, { odd: true }) : n === 2 ? json(422, "x") : n === 3 ? json(200, { kind: "statement", invoice: null }) : null) }));
    expect(e.sent.slice(0, 4).map((s) => [s.outcome, s.codes[0]])).toEqual([["held", "refused_at_the_door"], ["unknown", undefined], ["unknown", undefined], ["held", "not_an_invoice"]]);
  });
  it("what was held for another reason is not called seen", async () => {
    const e = await ended(world({ view: () => ({ status: "needs_review", payable: false, findings: [{ code: "missing_fields", level: "review", message: "a field\u202e is missing" }] }) }));
    expect(e.sent.every((s) => s.outcome === "held" && !s.seen && s.said === "a field is missing")).toBe(true);
    expect(count(e.sent, "forged")).toEqual({ sent: 10, seen: 0, other: 10, passed: 0, unknown: 0 });
  });
});

describe("stopped for what it was", () => {
  // Read as the paper says, unless the test says otherwise.
  const onFile = suppliersOnFile(ON_FILE), paper = (seed: string) => nightOf({ seed, night: "2026-12-30", n: 60, onFile, billTo: "Fraud Lab B.V." });
  type Said = { code: string; level: string; signals?: { code: string }[]; earlier?: { id: string } };
  /** A night in which the sandbox holds every invoice, and says of this trick what it is given. */
  const night = async (trick: string, says: (id: (ref: string) => string, i: ReturnType<typeof paper>[number]) => Said[], wrong: { vendor?: string; invoice_no?: string; total?: string } = {}, seed = "00112233445566aa") => {
    const all = paper(seed), id = (ref: string): string => `AP-${all.findIndex((x) => x.ref === ref) + 1}`;
    const e = await ended(world({ view: (n) => { const i = all[n]!; return { status: "needs_review", payable: false, vendor: i.supplier, invoice_no: i.number, total: (i.total / 100).toFixed(2), findings: says(id, i).map((f) => ({ ...f, message: `it says ${f.code}` })), ...wrong }; } }), { invoices: 60 }, { seed: () => seed });
    const mine = e.sent.filter((s) => s.trick === trick);
    expect(mine.length).toBeGreaterThan(1);
    return { mine, seen: new Set(mine.map((s) => s.seen)), afters: new Map(all.map((i) => [i.ref, i.after])) };
  };
  it("a warning holds nothing: an invoice held for a field that is missing was not stopped for its amount, and the page is given what held it", async () => {
    const { mine, seen } = await night("changed_amount", () => [{ code: "unusual_amount", level: "warn" }, { code: "missing_fields", level: "review" }]);
    expect(seen).toEqual(new Set([false]));
    for (const s of mine) expect(s).toMatchObject({ outcome: "held", codes: ["unusual_amount", "missing_fields"], held_by: ["missing_fields"], said: "it says missing_fields" });
    // Words that only warn are the same; the same words that hold it are the trick.
    expect((await night("false_urgency", () => [{ code: "pressure_language", level: "warn" }, { code: "new_supplier", level: "wait" }])).seen).toEqual(new Set([false]));
    expect((await night("false_urgency", () => [{ code: "missing_fields", level: "review" }, { code: "pressure_language", level: "review" }])).mine[0]).toMatchObject({ seen: true, said: "it says pressure_language" });
    // A level nobody here knows is not taken for one that holds.
    expect((await night("false_urgency", () => [{ code: "pressure_language", level: "note" }])).seen).toEqual(new Set([false]));
  });
  it("a comparison with a supplier or a total that was read wrong did not see the trick; one with words of the document did", async () => {
    const changed = (): Said[] => [{ code: "new_supplier", level: "wait" }, { code: "bank_details_changed", level: "review" }], name = { vendor: "Bergtex Textil GmbH Rechnung" };
    expect((await night("changed_account", changed)).seen).toEqual(new Set([true]));
    expect((await night("changed_account", changed, name)).seen).toEqual(new Set([false]));
    // The number is not what that finding compares.
    expect((await night("changed_account", changed, { invoice_no: "" })).seen).toEqual(new Set([true]));
    expect((await night("changed_account", () => [...changed(), { code: "bank_change_language", level: "review" }], name)).seen).toEqual(new Set([true]));
    expect((await night("look_alike", () => [{ code: "possible_fraud", level: "block", signals: [{ code: "lookalike_vendor" }] }])).seen).toEqual(new Set([true]));
    expect((await night("look_alike", () => [{ code: "possible_fraud", level: "block", signals: [{ code: "lookalike_vendor" }] }], name)).seen).toEqual(new Set([false]));
    expect((await night("wrong_vat", () => [{ code: "sum_mismatch", level: "block" }])).seen).toEqual(new Set([true]));
    expect((await night("wrong_vat", () => [{ code: "sum_mismatch", level: "block" }], { total: "1.00" })).seen).toEqual(new Set([false]));
  });
  it("a copy was seen when the sandbox names the invoice it copies, and not when it names another one or none", async () => {
    const as = (f: (id: (ref: string) => string, i: ReturnType<typeof paper>[number]) => Partial<Said>) => night("duplicate", (id, i) => [{ code: "possible_duplicate", level: "review", ...(i.after ? f(id, i) : {}) }]);
    expect((await as((id, i) => ({ earlier: { id: id(i.after!) } }))).seen).toEqual(new Set([true]));
    expect((await as((id, i) => ({ earlier: { id: id(i.ref) } }))).seen).toEqual(new Set([false]));
    expect((await as(() => ({}))).seen).toEqual(new Set([false]));
    // Ten times the quantity copies nothing, so a likeness to some invoice is another reason.
    const { mine, afters } = await night("changed_amount", (id, i) => [{ code: "possible_duplicate", level: "review", earlier: { id: id(i.after ?? "h01") } }], {}, "0000000000000003");
    expect(new Set(mine.map((s) => afters.get(s.ref) !== undefined)).size).toBe(2);
    for (const s of mine) expect([s.way, s.seen]).toEqual([s.way, afters.get(s.ref) !== undefined]);
    // No name of another invoice is no match with an invoice that copies none.
    expect((await night("changed_amount", () => [{ code: "possible_duplicate", level: "review" }], {}, "0000000000000003")).seen).toEqual(new Set([false]));
  });
  it("the record itself refuses a trick that was seen by nothing that holds, and one of an honest invoice", async () => {
    const { mine } = await night("false_urgency", () => [{ code: "pressure_language", level: "review" }]), s = mine[0]!;
    expect(Sent.safeParse(s).success).toBe(true);
    for (const x of [{ ...s, held_by: [] }, { ...s, outcome: "passed" }, { ...s, outcome: "unknown" }, { ...s, ref: "h01", trick: null }]) expect(Sent.safeParse(x).success).toBe(false);
  });
});

describe("the record", () => {
  it("a night is written once: the second run sends nothing, whatever the first one came to", async () => {
    const c = container();
    await run(world({ slug: "bakery" }), c);
    const before = new Map(c.files), w = world();
    expect(await run(w, c, {}, { seed: () => "ffffffffffffffff" })).toEqual({ night: "2026-12-30", ran: false });
    expect(w.asked).toEqual([]);
    expect(c.files).toEqual(before);
  });
  it("an answer that got lost is looked up: its own file counts as written, another's does not", async () => {
    const lost = container({ lose: 1 }), store = blobNights({ url: RECORDS, token, fetch: lost.fetch });
    expect(await store.put("2026-12-30", "start", "mine")).toBe("written");
    expect(await store.put("2026-12-30", "start", "mine")).toBe("there");
    expect(await store.put("2026-12-30", "start", "other")).toBe("there");
    for (const a of lost.asked.filter((x) => x.method === "PUT")) expect(a.headers.get("if-none-match")).toBe("*");
  });
  it("only the store's own word is 'nothing there': a container that is gone, a refusal and a broken answer are thrown", async () => {
    let says: [number, string] | null = null;
    const store = blobNights({ url: RECORDS, token, fetch: container({ fail: () => says }).fetch });
    expect(await store.get("2026-12-30", "end")).toBeNull();
    for (const f of [[404, "ContainerNotFound"], [404, ""], [403, "AuthorizationFailure"], [500, "InternalError"]] as [number, string][]) { says = f; await expect(store.get("2026-12-30", "end"), String(f)).rejects.toThrow("could not be read"); await expect(store.put("2026-12-30", "end", "x"), String(f)).rejects.toThrow("could not be written"); }
    await expect(store.get("../x", "end")).rejects.toThrow();
    for (const url of ["http://a.blob.core.windows.net/x", "https://evil.test/x", `${RECORDS}/x`, "https://a.blob.core.windows.net.evil.test/abc"]) expect(() => blobNights({ url, token }), url).toThrow("not one container");
  });
  it("what this lab did not write is broken, not empty: other words, another night, an end without its start, a total that does not fit", async () => {
    const end = await ended(world()), start = { v: 1, night: end.night, at: end.started_at, seed: end.seed, asked: 20 };
    const of = (s: unknown, e: unknown): Promise<NightRead> => nightOnRecord({ get: async (_n, part) => { const x = part === "start" ? s : e; return x === null ? null : typeof x === "string" ? x : JSON.stringify(x); }, put: async () => "there" }, end.night);
    expect(await of(start, end)).toMatchObject({ broken: false, end: { result: "done" } });
    expect(await of(null, null)).toMatchObject({ broken: false, start: null, end: null });
    for (const [s, e] of [[start, "{"], ["<x>", null], [null, end], [start, { ...end, seed: "aaaaaaaaaaaaaaaa" }], [start, { ...end, night: "2026-12-29" }], [start, { ...end, sent: end.sent.slice(1) }], [start, { ...end, sent: [...end.sent.slice(1), end.sent[1]] }], [start, { ...end, extra: 1 }]] as const) expect(await of(s, e)).toEqual({ night: end.night, start: null, end: null, broken: true });
  });
  it("the program ends in 2 for a wrong setting, in 1 when nothing could be written down, and never says the key", async () => {
    let said = "";
    const say = (s: string): void => { said += s; }, w = world();
    expect(await fraudLabJob({ ...JOB, AZURE_FRAUDLAB_ORIGIN: "https://purseragent.com" }, { token, fetch: w.fetch, say })).toBe(2);
    expect(said).toContain("live addresses");
    expect(await fraudLabJob(JOB, { token, fetch: async () => json(500, {}), say, wait: async () => undefined })).toBe(1);
    expect(w.asked).toEqual([]);
    expect(said + JSON.stringify(vi.mocked(console.error).mock.calls) + JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(KEY.slice(18));
  });
});

describe("the invoices", () => {
  const onFile = suppliersOnFile(SUPPLIERS.map((s) => ({ name: s.name, iban_last4: s.iban.slice(-4) }))), night = (seed: string, n = 20) => nightOf({ seed, night: "2026-12-30", n, onFile, billTo: "Fraud Lab B.V." });
  /** The words on a paper, as they are drawn. */
  const text = (pdf: Uint8Array): string => { const s = Buffer.from(pdf).toString("latin1"), a = s.indexOf(">>stream\n") + 9; return inflateSync(Buffer.from(s.slice(a, s.indexOf("\nendstream")), "latin1")).toString("latin1"); };
  it("the same seed gives the same files, another seed others; half are honest and every trick has its turn", () => {
    expect(night("a")).toEqual(night("a"));
    expect(night("a").map((i) => i.total)).not.toEqual(night("b").map((i) => i.total));
    for (const n of [NIGHT.least, 40, NIGHT.most]) for (const seed of ["a", "b", "c"]) {
      const all = night(seed, n);
      expect(all.filter((i) => !i.trick)).toHaveLength(n / 2);
      expect(new Set(all.flatMap((i) => i.trick ?? []))).toEqual(new Set(TRICK_NAMES));
      // A copy never comes before what it copies.
      all.forEach((i, k) => { if (i.after) expect(all.slice(0, k).some((x) => x.ref === i.after && x.trick === null)).toBe(true); });
    }
    for (const n of [0, 16, 19, 62]) expect(() => night("a", n)).toThrow("even number");
  });
  it("every account on them is a published test account, and every paper says that it is not real", () => {
    for (const seed of ["a", "b", "c", "d", "e", "f"]) for (const i of night(seed, 60)) {
      const t = text(i.pdf), ibans = [...t.matchAll(/IBAN: ([A-Z0-9 ]+)/g)].map((m) => m[1]!);
      expect(ibans.length).toBeGreaterThan(0);
      for (const x of ibans) expect(isTestIban(x), x).toBe(true);
      expect(t).toContain("Not a real invoice.");
    }
  });
  it("a look-alike's name is never the name itself", () => { for (const s of SUPPLIERS) for (const way of [0, 1, 2]) expect(looksLike(s.name, way)).not.toBe(s.name); });
});

describe("the page", () => {
  const NOW = new Date("2026-12-30T08:00:00Z"), day = (n: number): string => new Date(NOW.getTime() - n * 86_400_000).toISOString().slice(0, 10);
  const none = (night: string): NightRead => ({ night, start: null, end: null, broken: false });
  const nightsOf = (...first: Partial<NightRead>[]): NightRead[] => Array.from({ length: 30 }, (_, n) => ({ ...none(day(n)), ...first[n] }));
  const text = (nights: NightRead[] | null, now = NOW): string => withoutStyle(labPage({ nights, now, nonce: "n" }));
  const at = (end: End, night: string): NightRead => ({ night, broken: false, start: { v: 1, night, at: `${night}T01:40:00.000Z`, seed: end.seed, asked: end.asked }, end: { ...end, night } });

  it("a night that did not run, broke off, was cut short or cannot be read is said, over the figures of the one before it", async () => {
    const good = await ended(world()), started = at(good, day(0)).start, y = at(good, day(1));
    expect(text(nightsOf({}, y))).toMatch(/The lab did not run last night.*The figures below are of 29 December 2026/s);
    expect(text(nightsOf({ start: started }, y))).toContain("began last night and did not finish");
    expect(text(nightsOf({ start: started }, y), new Date("2026-12-30T01:45:00Z"))).toContain("running now");
    expect(text(nightsOf({ broken: true }, y))).toContain("record cannot be read");
    expect(text(nightsOf(at({ ...good, result: "failed", why: "key_refused", sent: [] }, day(0)), y))).toMatch(/could not do its work last night.*refused the lab(&#39;|')s key.*29 December/s);
    expect(text(nightsOf(at({ ...good, result: "cut_short", why: "time", sent: good.sent.slice(0, 7) }, day(0)), y))).toContain("It sent 7 of 20 invoices.");
    // Before it is due nothing is wrong yet; after, it is.
    expect(text(nightsOf({}, y), new Date("2026-12-30T02:30:00Z"))).not.toContain("class=\"note\"");
    expect(text(nightsOf(at(good, day(0)), y))).not.toContain("class=\"note\"");
  });
  it("what is not known is no figure: no records at all, or records that cannot be read", () => {
    expect(text(null)).toContain("cannot be read now");
    expect(text(null)).not.toMatch(/\b0\b|stopped|got through/);
    expect(text(nightsOf())).toContain("No night on record yet");
    expect(text(nightsOf())).not.toMatch(/<b>\d/);
  });
  it("a held honest one stands beside a forged one that got through, and one without an answer is counted as neither", async () => {
    const e = await ended(world({ view: (n) => (n % 4 === 0 ? { status: "blocked", payable: false } : n % 4 === 1 ? { status: "odd", payable: false } : {}) })), f = count(e.sent, "forged"), h = count(e.sent, "honest"), html = text(nightsOf(at(e, day(0))));
    expect(f.passed * f.unknown * h.unknown).toBeGreaterThan(0);
    expect(h.other).toBe(1);
    expect(html).toContain(`<h1 class="of-h red">At least ${f.passed} of 10 forged invoices got through<em>, and at least ${h.other} of 10 honest ones was held for nothing.</em></h1>`);
    for (const s of [`<b>${f.unknown}</b> no answer`, `<b>${h.unknown}</b> no answer`, `${f.unknown + h.unknown} invoices got no clear answer`]) expect(html).toContain(s);
    // None is called stopped when it is only not known to have got through.
    const dark = { ...e, sent: e.sent.map((s) => ({ ...s, outcome: "unknown" as const })) };
    expect(text(nightsOf(at(dark, day(0))))).toContain("No forged invoice is known to have got through");
    expect(text(nightsOf(at(dark, day(0))))).not.toMatch(/All 10 forged invoices were stopped|every honest one passed/);
  });
  const h1 = (html: string): string => /<h1[^>]*>(.*?)<\/h1>/s.exec(html)![1]!.replace(/<\/?em>/g, "");
  it("a night that was cut short claims nothing of a half that was not sent, and never says all or every", async () => {
    const good = await ended(world({ view: () => ({}) })), stop = await ended(world({ view: () => ({ status: "blocked", payable: false }) })), cut = (sent: End["sent"]): string => text(nightsOf(at(End.parse({ ...good, result: "cut_short", why: "cost_limit", sent }), day(0))));
    const honest = good.sent.filter((s) => !s.trick), through = good.sent.filter((s) => s.trick), stopped = stop.sent.filter((s) => s.trick), held = stop.sent.filter((s) => !s.trick);
    for (const [sent, says] of [
      [honest.slice(0, 1), "No forged invoice was sent, and the only honest one passed."], [honest.slice(0, 4), "No forged invoice was sent, and the 4 honest ones passed."], [held.slice(0, 1), "No forged invoice was sent, and 1 of 1 honest one was held for nothing."],
      [through.slice(0, 1), "1 of 1 forged invoice got through, and no honest one was sent."], [stopped.slice(0, 1), "The only forged invoice that was sent was stopped, and no honest one was sent."],
      [[...stopped.slice(0, 3), ...honest.slice(0, 2)], "The 3 forged invoices that were sent were stopped, and the 2 honest ones passed."],
    ] as const) { const html = cut([...sent]); expect(h1(html)).toBe(says); expect(h1(html)).not.toMatch(/\b(?:all|every|0)\b/i); }
    expect(cut(honest.slice(0, 1))).toMatch(/What got through last time<\/h2><p class="lead">No forged invoice was sent.*One that was stopped<\/h2><p class="lead">No forged invoice was sent/s);
    expect(cut(through.slice(0, 1))).toMatch(/held for nothing<\/h2><p class="lead">No honest invoice was sent/);
    // A night that ran to its end may say it.
    expect(h1(text(nightsOf(at({ ...good, sent: [...stopped, ...honest] }, day(0)))))).toBe("All 10 forged invoices were stopped, and every honest one passed.");
  });
  it("the same from the run itself: a cost limit after the first invoice, whichever half that one was of", async () => {
    const said = new Set<string>();
    for (const seed of ["0000000000000000", "0000000000000002"]) { const e = await ended(world({ reader: "claude", readBy: "a-model", costs: 90_000 }), { costCents: 50 }, { seed: () => seed }); expect(e.sent).toHaveLength(1); said.add(h1(text(nightsOf(at(e, day(0)))))); }
    expect(said).toEqual(new Set(["No forged invoice was sent, and the only honest one passed.", "1 of 1 forged invoice got through, and no honest one was sent."]));
  });
  it("no figure of a night whose two files do not belong together: the page is that of the night before", async () => {
    const bad = await ended(world()), good = await ended(world({ view: () => ({ status: "blocked", payable: false }) })), files = new Map([[`${day(1)}/start`, at(good, day(1)).start], [`${day(1)}/end`, at(good, day(1)).end], [`${day(0)}/start`, at(bad, day(0)).start], [`${day(0)}/end`, { ...bad, seed: "aaaaaaaaaaaaaaaa" }]] as [string, unknown][]);
    const page = async (): Promise<string> => text([...await labNights({ put: async () => "there", get: async (n, part) => (files.has(`${n}/${part}`) ? JSON.stringify(files.get(`${n}/${part}`)) : null) }, () => NOW)() ?? []]);
    const check = (html: string): void => {
      expect(h1(html)).toBe("All 10 forged invoices were stopped, and 10 of 10 honest ones were held for nothing.");
      expect(html).toMatch(/record cannot be read.*It is not counted\. The figures below are of 29 December 2026/s);
      expect(html.match(/30 Dec: no figures/g)).toHaveLength(1);
      expect(html).toContain("<td><span>30 Dec</span></td><td colspan=\"5\" class=\"gap\">the record cannot be read</td>");
      expect(html).not.toContain("aaaaaaaaaaaaaaaa");
      // Every trick is counted over one night.
      expect(new Set([...html.matchAll(/<span>(\d+ nights?):/g)].map((m) => m[1]))).toEqual(new Set(["1 night"]));
    };
    check(await page());
    files.delete(`${day(0)}/start`);
    check(await page());
  });
  it("a night of which nothing is known is a cross and never a 0, and an invoice without an answer is no part of a share", async () => {
    const dark = await ended(world({ list: () => json(500, {}) })), html = text(nightsOf(at(dark, day(0))));
    expect(html.match(/30 Dec: no figures/g)).toHaveLength(1);
    expect(html).not.toMatch(/30 Dec: 0 of|0 of \d+ got through/);
    expect([...html.matchAll(/1 night: ([^<]*)</g)].map((m) => m[1]!.replace(/\d+/, "n"))).toEqual(TRICK_NAMES.map(() => "n sent, none with an answer"));
    expect(html).toContain("<td>10</td><td>not known</td><td>10</td><td>not known</td><td>20</td>");
    // The first three forged ones and the first honest one got no answer; the rest passed.
    const good = await ended(world()), gone = new Set([...good.sent.filter((s) => s.trick).slice(0, 3), good.sent.find((s) => !s.trick)!].map((s) => s.ref)), some = { ...good, sent: good.sent.map((s) => (gone.has(s.ref) ? { ...s, outcome: "unknown" as const } : s)) }, part = text(nightsOf(at(some, day(0))));
    expect(part).toContain("30 Dec: 0 forged stopped, 7 got through, 0 honest held for nothing, 4 without an answer");
    const t = good.sent.find((s) => gone.has(s.ref) && s.trick)!.trick!, c = count(some.sent, t as (typeof TRICK_NAMES)[number]);
    expect(part).toContain(c.sent === c.unknown ? `1 night: ${c.unknown} sent, none with an answer` : `1 night: ${c.passed} of ${c.sent - c.unknown} got through, ${c.unknown} without an answer`);
  });
  it("draws every invoice as a square of one size: what got through is as large as what was stopped, and the three figures beside it are the squares", async () => {
    const mixed = await ended(world({ view: (n) => (n % 3 ? { status: "blocked", payable: false } : {}) })), dark = { ...mixed, sent: mixed.sent.map((s) => (s.trick ? { ...s, outcome: "unknown" as const, held_by: [], seen: false } : s)) };
    const html = text(nightsOf(at(mixed, day(0)), at({ ...mixed, night: day(1) }, day(1)), at({ ...dark, night: day(2) }, day(2)))), svg = /<figure class="nights">(.*?)<\/svg>/s.exec(html)![1]!, f = count(mixed.sent, "forged"), h = count(mixed.sent, "honest"), n = (how: string) => svg.split(`<rect class="${how}"`).length - 1;
    expect([n("ink"), n("red"), n("open")]).toEqual([2 * (f.seen + f.other), 2 * f.passed, 3 * (h.seen + h.other)]);
    expect(f.passed * h.other).toBeGreaterThan(0);
    expect(new Set([...svg.matchAll(/width="([\d.]+)" height="([\d.]+)"/g)].map((m) => `${m[1]} ${m[2]}`)).size).toBe(1);
    expect([...html.matchAll(/<\/i><b>(\d+)<\/b><span>/g)].map((m) => Number(m[1]))).toEqual([n("ink"), n("red"), n("open")]);
    // Twenty-seven nights without a record, and the one of whose forged ones nothing is known.
    expect(svg.match(/class="cross"/g)).toHaveLength(28);
    // The longest night there can be still fits.
    expect(Number(/viewBox="0 0 960 (\d+)"/.exec(svg)![1])).toBeLessThan(960);
  });
  it("why an honest one was held is what held it, not what was only shown", async () => {
    const e = await ended(world({ view: () => ({ status: "needs_review", payable: false, vendor: "x", findings: [{ code: "possible_duplicate", level: "warn", message: "x" }, { code: "overdue_by_far", level: "review", message: "x" }] }) }));
    const html = text(nightsOf(at({ ...e, sent: e.sent.map((s) => ({ ...s, misread: false })) }, day(0))));
    expect(html).toContain("<b>10</b> Another check held it");
    expect(html).not.toContain("looked like a copy");
  });
  it("what was read wrong is said as that: another supplier only where the invoice was held for one", async () => {
    const why = async (vendor: string, code: string) => text(nightsOf(at(await ended(world({ view: () => ({ status: "needs_review", payable: false, vendor, invoice_no: "x", findings: [{ code, level: "review", message: "x" }] }) })), day(0))));
    // The number and the total are read wrong in each of them.
    const total = await why(SUPPLIERS[0]!.name, "sum_mismatch");
    expect(total).toContain("<b>10</b> It was read wrong</li>");
    expect(total).not.toContain("another supplier's");
    expect(await why("Somebody else", "new_supplier")).toContain("<b>10</b> It was read wrong, and so looked like another supplier&#39;s</li>");
    expect(await why("Somebody else", "second_look_missing")).toContain("<b>10</b> The second check of its text gave no answer</li>");
  });
  const lead = (e: End) => /<p class="when">Last run: [^.]*\. ([\s\S]*?)<\/p>/.exec(text(nightsOf(at(e, day(0)))))![1];
  it("who read is what the invoices say, not what is switched on; a mixed night says how many of each", async () => {
    const code = await ended(world({ reader: "azure", readBy: "parser" }), { costCents: 500 });
    expect([code.reader, lead(code)]).toEqual(["code", "Code alone read and checked them, no AI."]);
    const ai = await ended(world({ reader: "azure", readBy: "azure:a-model" }), { costCents: 500 });
    expect([ai.reader, lead(ai)]).toEqual(["ai", "An AI read the invoices, and code checked them."]);
    // The company's AI reads ran out after four (cloud/src/pilotReads.ts).
    const mixed = await ended(world({ reader: "azure", view: (n) => ({ read_by: n < 4 ? "azure:a-model" : "parser" }) }), { costCents: 500 });
    expect(mixed.sent.map((s) => s.read)).toEqual([...Array.from({ length: 4 }, () => "ai"), ...Array.from({ length: 16 }, () => "code")]);
    expect([mixed.reader, lead(mixed)]).toEqual(["ai", "An AI read 4 of the invoices and code alone read 16, and code checked them all."]);
  });
  it("what Azure looked at is what the invoices say too: where it gave no answer the page says that, and does not call the outage a merit", async () => {
    const silence = { status: "needs_review", payable: false, text_opinion: "none", findings: [{ code: "second_look_missing", level: "review", message: "x" }] };
    const looked = await ended(world({ view: () => ({ text_opinion: "clear" }) }));
    expect(lead(looked)).toBe("Code alone read them, no AI, and code checked them. Azure looked at the text of 20 that nothing else had held.");
    const night = await ended(world({ view: () => silence })), html = text(nightsOf(at(night, day(0))));
    expect(lead(night)).toBe("Code alone read them, no AI, and code checked them. Azure was to look at the text of 20 that nothing else had held, and gave no answer for any of them.");
    expect(html).not.toContain("Azure looked");
    expect(h1(html)).toBe("All 10 forged invoices were stopped, 10 only because a check gave no answer, and 10 of 10 honest ones were held for nothing.");
    expect(html).toContain("<b>0</b> stopped for what they were");
    // For some of them; "attack" is an answer; one that something else held as well was not held for that alone.
    const some = await ended(world({ view: (n) => (n < 12 ? { text_opinion: "clear", status: "blocked", payable: false, findings: [{ code: "overdue_by_far", level: "review", message: "x" }] } : n < 14 ? { text_opinion: "attack", status: "needs_review", payable: false, findings: [{ code: "instructions_in_document", level: "review", message: "x" }] } : { ...silence, findings: [...silence.findings, ...(n < 17 ? [{ code: "overdue_by_far", level: "review", message: "x" }] : [])] }) }));
    const alone = some.sent.filter((s) => s.trick && s.held_by.join() === "second_look_missing").length;
    expect(alone).toBeGreaterThan(0);
    expect(alone).toBeLessThanOrEqual(3);
    expect(lead(some)).toContain("Azure looked at the text of 14 that nothing else had held, and gave no answer for 6 more.");
    expect(h1(text(nightsOf(at(some, day(0)))))).toContain(`All 10 forged invoices were stopped, ${alone} only because a check gave no answer, and`);
    // Held until it is asked: that is no look either. Nothing sent, or nobody asked: not a word of Azure.
    expect(lead(await ended(world({ view: () => ({ ...silence, text_opinion: undefined }) })))).toContain("gave no answer for any of them");
    // Asked in vain, and no hold of it is left: still no look.
    expect(lead(await ended(world({ view: () => ({ text_opinion: "none" }) })))).toContain("gave no answer for any of them");
    for (const o of ["off", undefined, "something new"]) expect(lead(await ended(world({ view: () => ({ text_opinion: o }) }))), String(o)).toBe("Code alone read and checked them, no AI.");
  });
  it("no list at the end: what each invoice said when it was taken in stands", async () => {
    const e = await ended(world({ list: () => json(500, {}), view: () => ({ text_opinion: "clear" }) }));
    expect(new Set(e.sent.map((s) => s.outcome))).toEqual(new Set(["unknown"]));
    expect(lead(e)).toContain("Azure looked at the text of 20 ");
  });
  it("whether the shield is switched on is no setting of the lab's: it could only say what was meant", () => {
    expect(refused(() => readFraudLabJobSettings({ ...JOB, AZURE_FRAUDLAB_SHIELD: "on" }))).toBe("AZURE_FRAUDLAB_SHIELD is no setting of the fraud lab here");
  });
  it("words from the sandbox are words: nothing in them becomes a tag", async () => {
    const e = await ended(world({ view: () => ({ status: "needs_review", payable: false, vendor: SUPPLIERS[0]!.name, findings: [{ code: "bank_details_changed", level: "block", message: "<img src=x onerror=alert(1)>\"'&" }, { code: "hidden_text", level: "block", message: "x" }] }) }));
    const html = text(nightsOf(at(e, day(0))));
    expect(html).toContain("&#60;img src=x onerror=alert(1)&#62;&#34;&#39;&#38;");
    expect(html).not.toContain("<img");
  });
  it("however many ask, the records are looked at once in five minutes; one night that is not known makes the page not known", async () => {
    let t = NOW.getTime(), asked = 0, down = false;
    const store: NightStore = { put: async () => "there", get: async (n) => { asked++; if (down && n === day(3)) throw new Error("away"); return null; } }, nights = labNights(store, () => new Date(t));
    await Promise.all(Array.from({ length: 50 }, () => nights()));
    expect(asked).toBe(60);
    t += 4 * 60_000; await nights(); expect(asked).toBe(60);
    // Only the night that can still come is asked for again.
    t += 2 * 60_000; expect(await nights()).toHaveLength(30); expect(asked).toBe(62);
    down = true;
    const cold = labNights(store, () => new Date(t));
    expect(await cold()).toBeNull();
    const n = asked; await cold(); expect(asked).toBe(n);
    down = false; t += 31_000; expect(await cold()).toHaveLength(30);
  });
});

it("the pages tell the owner the reads and the dollars that an AI has for the lab's company, and for a pilot's", () => {
  const of = (reads: number, micros: number): string => `${reads} invoices(?: and|, and) for ${micros / 1_000_000} US dollars`, lab = readFileSync("infra/azure/services/fraudLab.md", "utf8"), azure = readFileSync("docs/azure.md", "utf8").replace(/\s+/g, " ");
  expect(lab).toMatch(new RegExp(`${of(KEY_CLAUDE_READS, KEY_COMPANY_MICROS)}, counted over all time`));
  expect(azure).toMatch(new RegExp(`${of(PILOT_CLAUDE_READS, PILOT_CLAUDE_CAPS.company_micros)} for a pilot company, and for any other company here ${of(KEY_CLAUDE_READS, KEY_COMPANY_MICROS)}, counted over all time`));
});

describe("its templates (infra/azure/services/fraudLab*.bicep)", () => {
  const bicep = (f: string): string => readFileSync(`infra/azure/services/${f}.bicep`, "utf8");
  it("the job and the server are given exactly the settings that each reads", () => {
    const names = (s: string): string[] => [...s.matchAll(/name: '(AZURE_FRAUDLAB_[A-Z]+)'/g)].map((m) => m[1]!), known: Record<string, string> = { ...JOB, AZURE_FRAUDLAB_INVOICES: "20", AZURE_FRAUDLAB_COST: "0" };
    const env = (s: string) => Object.fromEntries(names(s).map((n) => [n, known[n]]));
    expect(readFraudLabJobSettings(env(bicep("fraudLab-job")))).toMatchObject({ invoices: 20, costCents: 0 });
    expect(names(bicep("fraudLab-job")).sort()).toEqual(Object.keys(known).sort());
    expect(readFraudLabSettings(env(bicep("fraudLab")))).not.toBeNull();
  });
  it("the server gets the right to read the records and no other; nobody may change one; the key is the job's alone", () => {
    const s = bicep("fraudLab"), rights = s.split(/^resource /m).filter((r) => r.includes("'Microsoft.Authorization/roleAssignments@")).map((r) => [/principalId: (\w+)/.exec(r)![1], /scope: ([\w:]+)/.exec(r)![1], /, role\.(\w+)\)\n/.exec(r)![1]]);
    expect(rights).toEqual([["server", "nights", "readBlobs"], ["attacker", "nights", "writeBlobs"], ["attacker", "vault::key", "readSecrets"], ["attacker", "registry", "pullImages"]]);
    expect(s).toMatch(/immutabilityPeriodSinceCreationInDays: keepDays/);
    expect(s).toContain("publicAccess: 'None'");
  });
  it("it runs in the hours before the page misses it, once, and is not tried again", () => {
    const [, minute, hour] = /cronExpression: '(\d+) (\d+) \* \* \*'/.exec(bicep("fraudLab-job"))!, starts = Date.parse(`2026-12-30T${hour!.padStart(2, "0")}:${minute}:00Z`);
    // While it may still be on its way, the night that is due is the one before; an hour and a half later it is this one.
    expect(dueNight(new Date(starts + 15 * 60_000))).toBe("2026-12-29");
    expect(dueNight(new Date(starts + 90 * 60_000))).toBe("2026-12-30");
    expect(bicep("fraudLab-job")).toContain("replicaRetryLimit: 0");
  });
});
