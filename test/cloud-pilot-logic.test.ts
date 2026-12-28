// The pilot made for a real company's records (12 Dec 2026; cloud/src/pilotFigures.ts, cloud/src/valueRoutes.ts,
// cloud/src/pilotProgram.ts and their console pages). What it holds:
//   - Shadow mode compares Purser with a person's decision only: Purser's own hold is never "agree"; the company says
//     what it did in its own process (a mark per invoice, its payments file) and that is what is compared.
//   - Each figure is defined once: Shadow mode, the pilot programme and the exit report show the same counts, and the
//     company's own invoices and the practice ones are counted apart.
//   - A fraud case that was not stopped is said for what it is, never as a miss it is not; a pass is named a miss.
//   - The supplier list never stores a full IBAN and puts no supplier on file: a listed supplier's invoice still waits
//     for a person's check and the CFO's passkey.
//   - The pilot page's "sign your first payment" step is a link to the invoice; nothing on it approves.
//   - A pilot company's menu: eight pages, the rest one search away.
// Refusals: a key, a role without ap, another company's invoice, a body that does not fit, a file with a bad row.
import { CSV_QUOTED_JS } from "../src/lib/csv.js";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LAZY_TENANT_TABLES, purgeExpired } from "../cloud/src/privacy.js";
import { consolePage } from "../cloud/src/console.js";
import { PILOT_JS } from "../cloud/src/consolePilot.js";
import { EXIT_JS } from "../cloud/src/consoleExit.js";
import { SHADOW_JS } from "../cloud/src/consoleShadow.js";
import { FRAUD_WORDS } from "../cloud/src/pilotFigures.js";
import { runPilotDrip } from "../cloud/src/pilotProgram.js";
import { accountSha, csvRows, ibanValid } from "../cloud/src/valueRoutes.js";
import { accountKey } from "../src/payouts/routes.js";
import { ibanSha } from "../src/agents/invoice.js";
import { SUPPLIERS } from "../src/sandbox/generator.js";
import { addPerson, ORIGIN, RP, signInAssertion, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

/**
 * The supplier list is a session-only step-up route (cloud/src/stepUp.ts): a signed-in person's passkey checked in the
 * last five minutes; the test's sessions are older on the test clock, so it carries a fresh step-up token. The marks and
 * the payments file are session writes without one (SESSION_WRITE_ROUTES): the token they carry here is not needed.
 */
const up = (c: TestCloud, t: { session: string; ownerPasskey?: TestTenant["ownerPasskey"]; passkey?: TestTenant["ownerPasskey"] }) => stepUpHeaders(c, t.session, (t.ownerPasskey ?? t.passkey)!);

const DAY = 86_400_000;
/** The parts of GET /v1/pilot/program and GET /v1/shadow/decisions these tests read. */
interface Figs { invoices: number; held_for_review: number; stopped: number; collected: number; real_account: number; new_supplier: number; other_review: number }
interface Group { invoices_handled: number; measured: { invoices: number }; minutes_saved: number | null }
interface Prog {
  checks: { all: Figs; yours: Figs; practice: Figs }; summary: { would: { held: number }; agree: number };
  stopped_cases: { total: number; fraud_sent: number }; steps: { checks: unknown; sign: { signed: number; next: { invoice_id: string; step: string; group: string; total_cents: number | null } | null } };
  time_saved: { invoices_handled: number; groups: { yours: Group; practice: Group } }; fraud: unknown;
  period: { day: number }; started_at: string; pilot_day: number;
}
const H = (ch: string) => ch.repeat(64);


/**
 * The three pages' own scripts (Shadow mode, the pilot programme, the exit report), run against a small stand-in for the
 * page (elements that keep their children and text) with the routes' answers: what each page renders, as text rows.
 */
interface FakeEl { tag: string; cls: string; kids: FakeEl[]; text: string; attrs: Record<string, string>; [k: string]: unknown }
function renderPages(answers: Record<string, unknown>, who: unknown): Record<"shadow" | "pilot" | "exit", FakeEl> {
  const mk = (tag: string, cls = "", kids?: unknown): FakeEl => {
    const e: FakeEl = { tag, cls, kids: [], text: "", attrs: {}, style: {}, dataset: {}, hidden: false, disabled: false, children: [] as FakeEl[] };
    const add = (k: unknown): void => { if (k == null || k === false) return; if (Array.isArray(k)) { k.forEach(add); return; } if (typeof k === "object") e.kids.push(k as FakeEl); else e.kids.push({ ...mk("#text"), text: String(k) }); };
    Object.assign(e, {
      append: (...k: unknown[]) => add(k), replaceChildren: (...k: unknown[]) => { e.kids = []; add(k); }, setAttribute: (a: string, v: string) => { e.attrs[a] = v; },
      removeAttribute: () => undefined, querySelector: () => null, querySelectorAll: () => [], insertBefore: (k: unknown) => add(k), set textContent(v: string) { e.kids = []; e.text = String(v); }, get textContent() { return e.text; },
    });
    add(kids);
    return e;
  };
  const roots: Record<string, FakeEl> = {};
  let current = "";
  const env: Record<string, unknown> = { running: () => () => true,
    el: (tag: string, cls?: string, kids?: unknown) => mk(tag, cls, kids), ic: () => mk("i"), t: (k: string) => k, head: (h: string, sub: string, tools?: unknown) => mk("div", "head", [h, sub, tools]),
    title: () => undefined, view: () => (roots[current] ??= mk("main")), api: async (path: string) => answers[path.split("?")[0]!], me: async () => who, ME: who, NL: false, inSandbox: (m: { sandbox?: { on?: boolean } } | null) => !!m?.sandbox?.on, S: { via: "" },
    btn: (label: string) => mk("button", "btn", label), fld: (label: string, c: unknown) => mk("div", "", [label, c]), note: (text: string) => mk("p", "note", text),
    stateBox: (_k: string, _i: string, a: string, b: string) => mk("div", "state", [a, b]), stamp: (x: string) => x, day: (x: string) => String(x).slice(0, 10), cur: (c: string) => c, cents: (n: number) => (n / 100).toFixed(2), mc: (c: string, n: number) => `${c} ${(n / 100).toFixed(2)}`, ma: (c: string, a: string) => `${c} ${a}`,
    heldWhy: () => "held", riseIn: () => undefined, Expired: class {}, tile: (label: string, _i: string, value: string, extra: string) => mk("div", "tile", [label, value, extra]), dcard: (cls: string, h: string, sub: string, body: unknown) => mk("section", cls, [h, sub, body]),
    document: { querySelector: () => null, querySelectorAll: () => [], createElementNS: (_n: string, tag: string) => mk(tag) }, window: { print: () => undefined, matchMedia: () => ({ matches: true }) }, matchMedia: () => ({ matches: true }),
    setTimeout: () => 0, clearTimeout: () => undefined, $: () => null,
    // The Settings page's Feedback box (cloud/src/consoleCompany.ts), which the pilot programme page shows too.
    feedbackCard: () => mk("section", "feedback"), pilotHub: async () => [mk("section", "hub")],
    // A part behind its own line (cloud/src/consoleRecords.ts).
    inLang: (w: string[]) => w[0],
    recFold: (h: string, kids: unknown) => mk("details", "rec-fold door", [mk("summary", "", h), ...[kids].flat()]),
  };
  const src = `${SHADOW_JS}\n${EXIT_JS}\n${PILOT_JS}\nreturn { shadowView, exitView, pilotView };`;
  const views = new Function(...Object.keys(env), src)(...Object.values(env)) as Record<string, () => Promise<void>>;
  const run = async (name: string, fn: string) => { current = name; await views[fn]!(); };
  return { run, roots } as unknown as Record<"shadow" | "pilot" | "exit", FakeEl>;
}
/** An element's text rows: each table row's cells joined by "|", and every other text line. */
function rowsOf(e: FakeEl): string[] {
  const text = (x: FakeEl): string => x.text + x.kids.map(text).join(" ");
  const out: string[] = [];
  const walk = (x: FakeEl): void => {
    if (x.tag === "tr") { out.push(x.kids.map((k) => text(k).replace(/\s+/g, " ").trim()).join("|")); return; }
    if (x.text) out.push(x.text);
    x.kids.forEach(walk);
  };
  walk(e);
  return out;
}

describe("Shadow mode: only a person's decision counts", () => {
  let c: TestCloud, A: TestTenant, B: TestTenant;
  beforeAll(async () => { c = testCloud(); A = await c.tenant("alpha"); B = await c.tenant("bravo"); }, 60_000);
  afterAll(() => c.close());
  const invoice = async (t: TestTenant, id: string, o: { no: string; total: string; status: string; findings?: { code: string; level: string }[]; proposal?: string }) => {
    const body = { id, vendor: "Bergtex GmbH", invoice_no: o.no, currency: "EUR", total: o.total, status: o.status, proposal_id: o.proposal ?? null, findings: o.findings ?? [], received_at: "2026-11-02T09:00:00Z" };
    await c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, 'Bergtex GmbH', ?, '2026-12-31', 'EUR', ?, ?, ?, '2026-11-02T09:00:00Z', '2026-11-02T09:00:00Z', 1, ?, 'x')",
      [t.id, id, o.no, o.total, o.status, H("d"), JSON.stringify(body)]);
  };
  const shadow = async (t: TestTenant) => (await c.req("GET", "/v1/shadow/decisions", { key: t.session })).json as unknown as {
    items: { invoice_id: string; did: string; match: string; mark: string | null; csv_amount_differs: boolean; group: string }[];
    summary: { agree: number; differs: number; pending: number; unverified: number; would: { held: number }; groups: { yours: { invoices: number }; practice: { invoices: number } } };
    checks: { all: { held_for_review: number; stopped: number }; yours: { invoices: number } }; payments_file: { rows: number; matched: number; unmatched: number; ambiguous: number };
  };

  it("leaves Purser's own hold as 'no person decided yet', then compares with what the company marks it did", async () => {
    await invoice(A, "AP-1", { no: "BT-1", total: "120.00", status: "blocked", findings: [{ code: "possible_fraud", level: "block" }] });
    await invoice(A, "AP-2", { no: "BT-2", total: "80.00", status: "needs_review", findings: [{ code: "sum_mismatch", level: "block" }] });
    await invoice(A, "AP-3", { no: "BT-3", total: "50.00", status: "ready" });
    let d = await shadow(A);
    expect(d.summary).toMatchObject({ agree: 0, differs: 0, pending: 3 });
    // The checks' figures, once: the held ones are the "would hold" ones, and both are stopped as fraud or duplicate.
    expect(d.summary.would.held).toBe(d.checks.all.held_for_review);
    expect(d.checks.all).toMatchObject({ held_for_review: 2, stopped: 2 });
    expect(d.summary.groups.yours.invoices).toBe(3);
    // The company marks what it did in its own process: it paid the fraud case, rejected the other, paid the clean one.
    for (const [id, did] of [["AP-1", "paid"], ["AP-2", "rejected"], ["AP-3", "would_pay"]] as const) {
      const r = await c.req("POST", "/v1/shadow/marks", { key: A.session, headers: await up(c, A), body: { invoice_id: id, did } });
      expect(r.status, id).toBe(200);
    }
    d = await shadow(A);
    const by = Object.fromEntries(d.items.map((i) => [i.invoice_id, i]));
    expect(by["AP-1"]).toMatchObject({ did: "marked_paid", match: "differs", mark: "paid" });
    expect(by["AP-2"]).toMatchObject({ did: "marked_rejected", match: "agree" });
    expect(by["AP-3"]).toMatchObject({ did: "marked_would_pay", match: "agree" });
    // A new mark replaces the old one: one per invoice.
    expect((await c.req("POST", "/v1/shadow/marks", { key: A.session, headers: await up(c, A), body: { invoice_id: "AP-1", did: "rejected" } })).status).toBe(200);
    expect((await c.env.sql.all("SELECT id FROM shadow_marks WHERE tenant_id = ? AND invoice_id = 'AP-1'", [A.id])).length).toBe(1);
    expect((await shadow(A)).items.find((i) => i.invoice_id === "AP-1")).toMatchObject({ did: "marked_rejected", match: "agree" });
  });

  it("refuses a key, a role without ap, another company's invoice and a body that does not fit; nothing is written", async () => {
    const before = (await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM shadow_marks", []))!.n;
    const cfo = await addPerson(c, "alpha", A.session, "cfo");
    const viewer = await addPerson(c, "alpha", A.session, "viewer");
    const clerk = await addPerson(c, "alpha", A.session, "clerk");
    const admin = (await c.req("POST", "/v1/keys", { key: A.session, body: { name: "admin key", scopes: ["admin"] } })).json.api_key as string;
    const body = { invoice_id: "AP-3", did: "paid" };
    expect((await c.req("POST", "/v1/shadow/marks", { key: admin, body })).status).toBe(403);
    expect((await c.req("POST", "/v1/shadow/marks", { key: viewer.session, body })).status).toBe(403);
    expect((await c.req("POST", "/v1/shadow/marks", { key: cfo.session, body })).status).toBe(403);
    expect((await c.req("POST", "/v1/shadow/marks", { body })).status).toBe(401);
    // B cannot mark A's invoice: it is not in B's records.
    const other = await c.req("POST", "/v1/shadow/marks", { key: B.session, headers: await up(c, B), body });
    expect(other.status).toBe(404);
    expect(other.json.code).toBe("not_found");
    for (const bad of [{ invoice_id: "AP-3", did: "approved" }, { invoice_id: "AP-3", did: "paid", note: "x" }, { invoice_id: "<b>", did: "paid" }, { invoice_id: "AP-3" }]) {
      expect((await c.req("POST", "/v1/shadow/marks", { key: A.session, headers: await up(c, A), body: bad })).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM shadow_marks", []))!.n).toBe(before);
    // The AP clerk may say what the company did.
    expect((await c.req("POST", "/v1/shadow/marks", { key: clerk.session, headers: await up(c, clerk), body })).status).toBe(200);
  });

  it("takes what the company did from a signed-in session with no fresh passkey check; the supplier list needs one", async () => {
    // A session signed in long before (on the test clock) and no step-up token: the marks and the payments file pass.
    expect((await c.req("POST", "/v1/shadow/marks", { key: A.session, body: { invoice_id: "AP-3", did: "would_pay" } })).status).toBe(200);
    expect((await c.req("POST", "/v1/shadow/import", { key: A.session, body: { csv: "invoice_no,amount,date\nBT-3,50.00,2026-11-21\n" } })).status).toBe(200);
    // The supplier list does not.
    const s = await c.req("POST", "/v1/suppliers/import", { key: A.session, body: { csv: "name,iban,country\nAcme BV,4300,NL\n" } });
    expect(s.status).toBe(403);
    expect(s.json.code).toBe("step_up_required");
  });

  it("refuses the payments file to an admin key, a viewer, an accountant and the CFO; nothing is written", async () => {
    const count = async () => (await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM shadow_marks", []))!.n;
    const before = await count();
    const csv = "invoice_no,amount,date\nBT-3,50.00,2026-11-20\n";
    const admin = (await c.req("POST", "/v1/keys", { key: A.session, body: { name: "admin key two", scopes: ["admin"] } })).json.api_key as string;
    const viewer = await addPerson(c, "alpha", A.session, "viewer", "Viewer two");
    const accountant = await addPerson(c, "alpha", A.session, "accountant", "Accountant two");
    const cfo = await addPerson(c, "alpha", A.session, "cfo", "CFO two");
    for (const [who, key] of [["admin key", admin], ["viewer", viewer.session], ["accountant", accountant.session], ["cfo", cfo.session]] as const) {
      const r = await c.req("POST", "/v1/shadow/import", { key, body: { csv } });
      expect(r.status, who).toBe(403);
    }
    expect((await c.req("POST", "/v1/shadow/import", { body: { csv } })).status).toBe(401);
    expect(await count()).toBe(before);
  });

  it("imports the company's payments file: matched by invoice number, an amount that differs said, a bad row refuses the whole file", async () => {
    const aRows = (await shadow(A)).payments_file.rows;
    await invoice(B, "AP-B1", { no: "INV-77", total: "1309.50", status: "ready" });
    await invoice(B, "AP-B2", { no: "INV-78", total: "10.00", status: "needs_review", findings: [{ code: "possible_duplicate", level: "review" }] });
    const csv = "invoice_no;amount;date\r\ninv-77;1309,50;2026-11-20\r\n\"INV-78\";12.00;2026-11-21\r\nNOT-SEEN;5;2026-11-22\r\n";
    const r = await c.req("POST", "/v1/shadow/import", { key: B.session, headers: await up(c, B), body: { csv } });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ rows: 3, added: 3, already: 0 });
    // The same file again adds nothing.
    expect((await c.req("POST", "/v1/shadow/import", { key: B.session, headers: await up(c, B), body: { csv } })).json).toMatchObject({ added: 0, already: 3 });
    const d = await shadow(B);
    const by = Object.fromEntries(d.items.map((i) => [i.invoice_id, i]));
    expect(by["AP-B1"]).toMatchObject({ did: "csv_paid", match: "agree", csv_amount_differs: false });
    // Held by Purser as a possible duplicate, paid in the company's own process: they differ, and the amount is said.
    expect(by["AP-B2"]).toMatchObject({ did: "csv_paid", match: "differs", csv_amount_differs: true });
    expect(d.payments_file).toEqual({ rows: 3, matched: 2, unmatched: 1, ambiguous: 0 });
    // A row that does not read: the whole file is refused, its rows named, nothing added.
    const n = (await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM shadow_marks WHERE tenant_id = ?", [B.id]))!.n;
    for (const bad of ["invoice_no,amount,date\nX-1,12.345,2026-11-20\n", "invoice_no,amount,date\nX-1,=1+1,2026-11-20\n", "invoice_no,amount,date\nX-1,10,20-11-2026\n", "number,sum\nX-1,10\n", "invoice_no,amount,date\n"]) {
      const b = await c.req("POST", "/v1/shadow/import", { key: B.session, headers: await up(c, B), body: { csv: bad } });
      expect(b.status, bad).toBe(400);
      expect(String(b.json.error), bad).toMatch(/nothing was imported/);
    }
    expect((await c.req("POST", "/v1/shadow/import", { key: B.session, headers: await up(c, B), body: { csv: "x".repeat(200_001) } })).status).toBe(400);
    expect((await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM shadow_marks WHERE tenant_id = ?", [B.id]))!.n).toBe(n);
    // A's records are A's: B's file is not among A's payments.
    expect((await shadow(A)).payments_file.rows).toBe(aRows);
  });
});

describe("the supplier list: brought by the company, never a full IBAN, never on file", () => {
  let c: TestCloud, S: TestTenant, O: TestTenant;
  beforeAll(async () => { c = testCloud({ engine: true }); S = await c.tenant("sandco", { sandbox: true }); O = await c.tenant("other-co"); }, 120_000);
  afterAll(() => c.close());

  it("hashes an IBAN as Purser does everywhere, and checks its check digits", async () => {
    for (const iban of ["NL91ABNA0417164300", "DE89 3704 0044 0532 0130 00", "GB29NWBK60161331926819"]) {
      expect(ibanValid(iban), iban).toBe(true);
      const plain = iban.replace(/\s/g, "");
      expect(await accountSha(iban)).toBe(ibanSha(accountKey({ country: plain.slice(0, 2), currency: "EUR", accountName: "x", iban: plain, accountNumber: "", routingType: "", routingValue: "", swiftCode: "" })));
    }
    expect(ibanValid("NL91ABNA0417164301")).toBe(false);
    expect(ibanValid("NL91")).toBe(false);
    expect(csvRows("name,iban\n\"Acme, \"\"B.V.\"\"\",NL91ABNA0417164300\n")).toEqual([["name", "iban"], ["Acme, \"B.V.\"", "NL91ABNA0417164300"]]);
    // A quote that is never closed would swallow every row after it: refused, with nothing imported.
    expect(() => csvRows("name,iban\n\"Acme B.V.,NL91ABNA0417164300\nBergtex GmbH,DE89370400440532013000\n")).toThrow(/never closed/);
    expect(csvRows("name\n5\" pipe\n")).toEqual([["name"], ["5\" pipe"]]);
  });

  it("imports names, last fours and hashes; a listed supplier's invoice still waits for a person and the CFO", async () => {
    const newOnes = SUPPLIERS.filter((s) => !s.onFile);
    const csv = ["name,iban,country", ...newOnes.map((s) => `"${s.name}",${s.iban},`), "Kleine Leverancier BV,4300,NL"].join("\n");
    const r = await c.req("POST", "/v1/suppliers/import", { key: S.session, headers: await up(c, S), body: { csv } });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ rows: newOnes.length + 1, added: newOnes.length + 1, unchanged: 0 });
    expect(String(r.json.on_file_rule)).toMatch(/not on file/);
    // Never the full IBAN: the last four and the account's hash only.
    const rows = await c.env.sql.all<Record<string, unknown>>("SELECT * FROM supplier_list WHERE tenant_id = ?", [S.id]);
    for (const s of newOnes) expect(JSON.stringify(rows)).not.toContain(s.iban.replace(/\s/g, ""));
    expect(rows.find((x) => x.name === "Kleine Leverancier BV")).toMatchObject({ iban_last4: "4300", iban_sha256: null, country: "NL" });
    // Importing the same list again changes nothing and doubles nothing.
    expect((await c.req("POST", "/v1/suppliers/import", { key: S.session, headers: await up(c, S), body: { csv } })).json).toMatchObject({ added: 0, unchanged: newOnes.length + 1 });
    // Generated invoices from those suppliers: a listed one is still held as a new supplier, and nothing went on file.
    const g = await c.req("POST", "/v1/sandbox/generate", { key: S.session, body: { pack: "mixed", n: 12, seed: "listed-suppliers" } });
    expect(g.status).toBe(201);
    const listed = new Set(newOnes.map((s) => s.name));
    const fromListed = await c.env.sql.all<{ id: string; status: string; body_json: string }>("SELECT id, status, body_json FROM invoices WHERE tenant_id = ?", [S.id]);
    const waiting = fromListed.filter((i) => listed.has(JSON.parse(i.body_json).vendor) && (JSON.parse(i.body_json).findings as { code: string }[]).some((f) => f.code === "new_supplier"));
    expect(waiting.length).toBeGreaterThan(0);
    // Held for a person (as a new supplier, or for another check too), never payable.
    for (const i of waiting) { expect(["needs_vendor", "needs_review", "blocked"]).toContain(i.status); expect(JSON.parse(i.body_json).payable).toBe(false); }
    expect(waiting.some((i) => i.status === "needs_vendor")).toBe(true);
    // On file are only the suppliers the engine had on file (its seed): none of the listed ones went on file.
    const onFile = (await c.env.sql.all<{ name: string }>("SELECT name FROM vendors WHERE tenant_id = ?", [S.id])).map((v) => v.name);
    expect(onFile.length).toBeGreaterThan(0);
    expect(onFile.filter((n) => listed.has(n))).toEqual([]);
    // The sandbox tools' invoices are practice invoices, counted apart.
    expect((await c.env.sql.all("SELECT invoice_id FROM sandbox_generated WHERE tenant_id = ?", [S.id])).length).toBeGreaterThan(0);
    const sum = (await c.req("GET", "/v1/suppliers/summary", { key: S.session })).json as unknown as { listed: number; items: { name: string; status: string; on_file: boolean; listed: { account: string; iban_last4: string } | null }[] };
    expect(sum.listed).toBe(newOnes.length + 1);
    const seen = sum.items.find((x) => listed.has(x.name) && x.listed && x.listed.account !== "not_compared");
    expect(seen).toBeDefined();
    expect(seen).toMatchObject({ status: "on_your_list", on_file: false, listed: { account: "matches", listed_by: "Owner" } });
    expect((seen!.listed as unknown as { listed_at: string }).listed_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const shadow = (await c.req("GET", "/v1/shadow/decisions", { key: S.session })).json as unknown as { summary: { groups: { practice: { invoices: number }; yours: { invoices: number } } } };
    expect(shadow.summary.groups.practice.invoices).toBeGreaterThan(0);
    expect(shadow.summary.groups.yours.invoices).toBe(0);
    // Another company sees none of it.
    expect(((await c.req("GET", "/v1/suppliers/summary", { key: O.session })).json as unknown as { listed: number }).listed).toBe(0);
  }, 120_000);

  it("never lets an import change a listed account: a clerk's re-import with another IBAN is refused, the list unchanged", async () => {
    const first = "name,iban,country\nVeldhoek Leveranties BV,NL91ABNA0417164300,NL\n";
    expect((await c.req("POST", "/v1/suppliers/import", { key: S.session, headers: await up(c, S), body: { csv: first } })).status).toBe(200);
    const before = await c.env.sql.all("SELECT * FROM supplier_list WHERE tenant_id = ? ORDER BY id", [S.id]);
    const clerk = await addPerson(c, "sandco", S.session, "clerk");
    // Another valid IBAN for the same name (in other case and spacing): refused whole, the IBAN never in the answer.
    for (const csv of ["name,iban,country\nveldhoek  leveranties bv,DE89370400440532013000,DE\n", "name,iban,country\nVeldhoek Leveranties BV,4301,NL\n", "name,iban,country\nVeldhoek Leveranties BV,4300,NL\n"]) {
      const r = await c.req("POST", "/v1/suppliers/import", { key: clerk.session, headers: await up(c, clerk), body: { csv } });
      expect(r.status, csv).toBe(400);
      expect(String(r.json.error)).toMatch(/never changes a listed account/);
      expect(JSON.stringify(r.json)).not.toMatch(/DE89370400440532013000|NL91ABNA0417164300/);
    }
    // Two rows of one file naming one supplier with two accounts: refused too.
    const two = await c.req("POST", "/v1/suppliers/import", { key: S.session, headers: await up(c, S), body: { csv: "name,iban,country\nNieuw BV,NL91ABNA0417164300,NL\nNieuw BV,DE89370400440532013000,DE\n" } });
    expect(two.status).toBe(400);
    expect(String(two.json.error)).toMatch(/another account/);
    expect(await c.env.sql.all("SELECT * FROM supplier_list WHERE tenant_id = ? ORDER BY id", [S.id])).toEqual(before);
  });

  it("refuses an over-long name rather than cutting it, a country that is not the IBAN's, and never echoes an IBAN", async () => {
    const before = (await c.env.sql.all("SELECT id FROM supplier_list WHERE tenant_id = ?", [S.id])).length;
    const long = "A".repeat(140);
    for (const [csv, why] of [
      [`name,iban,country\n${long}B,4300,NL\n${long}C,4301,NL\n`, /longer than 140/],
      ["name,iban,country\nGrens BV,NL91ABNA0417164300,DE\n", /not the IBAN's own/],
      ["name,iban,country\nTypo BV,NL91ABNA0417164301,NL\n", /check digits/],
    ] as const) {
      const r = await c.req("POST", "/v1/suppliers/import", { key: S.session, headers: await up(c, S), body: { csv } });
      expect(r.status, csv).toBe(400);
      expect(String(r.json.error)).toMatch(why);
      expect(JSON.stringify(r.json)).not.toMatch(/NL91ABNA041716430[01]/);
    }
    expect((await c.env.sql.all("SELECT id FROM supplier_list WHERE tenant_id = ?", [S.id])).length).toBe(before);
    // A payments file's over-long invoice number is refused, not cut.
    // Two long numbers that differ only after their sixtieth character are two payments, never one "already there".
    const same = "8".repeat(70);
    const both = await c.req("POST", "/v1/shadow/import", { key: S.session, headers: await up(c, S), body: { csv: `invoice_no,amount,date\n${same}1,10,2026-11-20\n${same}2,10,2026-11-20\n` } });
    expect(both.json).toMatchObject({ added: 2, already: 0 });
    // One kept before under the cut name is still known as the same payment.
    await c.env.sql.run("UPDATE shadow_marks SET id = ? WHERE tenant_id = ? AND invoice_no = ?", [`c_${"8".repeat(60)}_2026-11-20_1000`, S.id, `${same}1`]);
    expect((await c.req("POST", "/v1/shadow/import", { key: S.session, headers: await up(c, S), body: { csv: `invoice_no,amount,date\n${same}1,10,2026-11-20\n` } })).json).toMatchObject({ added: 0, already: 1 });
    const p = await c.req("POST", "/v1/shadow/import", { key: S.session, headers: await up(c, S), body: { csv: `invoice_no,amount,date\n${"9".repeat(121)},10,2026-11-20\n` } });
    expect(p.status).toBe(400);
    expect(String(p.json.error)).toMatch(/longer than 120/);
  });

  it("refuses a key, a role without ap and a file with a row that does not read; nothing is written", async () => {
    const before = (await c.env.sql.all("SELECT id FROM supplier_list WHERE tenant_id = ?", [S.id])).length;
    const admin = (await c.req("POST", "/v1/keys", { key: S.session, body: { name: "admin key", scopes: ["admin"] } })).json.api_key as string;
    const acc = await addPerson(c, "sandco", S.session, "accountant");
    const good = "name,iban,country\nAcme BV,NL91ABNA0417164300,NL\n";
    expect((await c.req("POST", "/v1/suppliers/import", { key: admin, body: { csv: good } })).status).toBe(403);
    expect((await c.req("POST", "/v1/suppliers/import", { key: acc.session, body: { csv: good } })).status).toBe(403);
    for (const bad of ["name,iban,country\nAcme BV,NL91ABNA0417164301,NL\n", "name,iban,country\nAcme BV,12,NL\n", "name,iban,country\n,NL91ABNA0417164300,NL\n", "name,iban,country\nAcme BV,4300,Netherlands\n", "supplier_name,account_no\nAcme,4300\n"]) {
      const r = await c.req("POST", "/v1/suppliers/import", { key: S.session, headers: await up(c, S), body: { csv: bad } });
      expect(r.status, bad).toBe(400);
      expect(String(r.json.error)).toMatch(/nothing was imported/);
    }
    expect((await c.req("POST", "/v1/suppliers/import", { key: S.session, headers: await up(c, S), body: { csv: good, extra: 1 } })).status).toBe(400);
    expect((await c.env.sql.all("SELECT id FROM supplier_list WHERE tenant_id = ?", [S.id])).length).toBe(before);
  });
});

describe("the pilot's figures, defined once and the same on every page", () => {
  let c: TestCloud, P: TestTenant;
  beforeAll(async () => {
    c = testCloud({ engine: true });
    P = await c.tenant("northwind", { pilot: true });
    expect((await c.req("POST", "/v1/pilot/program/start", { key: P.session, body: {} })).status).toBe(201);
    expect((await c.req("POST", "/v1/pilot/program/pace", { key: P.session, body: { pace: "10x" } })).status).toBe(200);
    for (let h = 0; h < 30; h++) { c.clock.now = new Date(c.clock.now.getTime() + DAY / 24); await runPilotDrip({ sql: c.env.sql, engine: c.env.engine! }, c.clock.now); }
    // The session from before is past its life on the moved clock: sign in again.
    const ch = await c.req("POST", "/v1/auth/challenge", { body: { tenant: "northwind" } });
    const s = await c.req("POST", "/v1/auth/login", { body: { tenant: "northwind", challenge_id: ch.json.challenge_id, credential_id: P.ownerPasskey.credential_id, assertion: signInAssertion(P.ownerPasskey, ch.json.challenge as string) } });
    P.session = s.json.session as string;
  }, 300_000);
  afterAll(() => c.close());

  it("shows the same checks on Shadow mode and the pilot programme (and so the exit report), its own invoices and the practice ones apart", async () => {
    const prog = (await c.req("GET", "/v1/pilot/program", { key: P.session })).json as unknown as Prog;
    const shadow = (await c.req("GET", "/v1/shadow/decisions", { key: P.session })).json as unknown as Prog;
    expect(prog.checks).toEqual(shadow.checks);
    expect(prog.checks.all.held_for_review).toBeGreaterThan(0);
    expect(prog.checks.all.stopped).toBeGreaterThan(0);
    expect(prog.checks.all.stopped).toBeLessThanOrEqual(prog.checks.all.held_for_review);
    expect(prog.checks.all.held_for_review).toBe(prog.checks.all.stopped + prog.checks.all.collected + prog.checks.all.real_account + prog.checks.all.new_supplier + prog.checks.all.other_review);
    expect(shadow.summary.would.held).toBe(prog.checks.all.held_for_review);
    expect(prog.stopped_cases.total).toBe(prog.checks.all.stopped);
    expect(prog.steps.checks).toMatchObject({ held_for_review: prog.checks.all.held_for_review, stopped: prog.checks.all.stopped });
    // Every invoice here is a practice one; the groups add up.
    expect(prog.checks.yours.invoices).toBe(0);
    expect(prog.checks.practice.invoices).toBe(prog.checks.all.invoices);
    expect(prog.time_saved.groups.practice.invoices_handled + prog.time_saved.groups.yours.invoices_handled).toBe(prog.time_saved.invoices_handled);
    expect(prog.time_saved.groups.yours.measured.invoices).toBe(0);
    expect(prog.time_saved.groups.yours.minutes_saved).toBeNull();
    // Nobody decided anything: Purser's own holds are never agreement.
    expect(shadow.summary.agree).toBe(0);
  });


  it("renders the same figures under the same labels on Shadow mode, the pilot programme and the exit report, in one state", async () => {
    const prog = (await c.req("GET", "/v1/pilot/program", { key: P.session })).json;
    const shadow = (await c.req("GET", "/v1/shadow/decisions", { key: P.session })).json;
    const who = (await c.req("GET", "/v1/me", { key: P.session })).json;
    const pages = renderPages({ "/v1/pilot/program": prog, "/v1/shadow/decisions": shadow }, who) as unknown as { run(name: string, fn: string): Promise<void>; roots: Record<string, FakeEl> };
    await pages.run("shadow", "shadowView"); await pages.run("pilot", "pilotView"); await pages.run("exit", "exitView");
    const rows = Object.fromEntries(Object.entries(pages.roots).map(([k, v]) => [k, rowsOf(v)])) as Record<string, string[]>;
    const C = (prog as unknown as Prog).checks;
    // The checks' table: the same rows, word for word and number for number, on all three pages.
    const table = (r: string[]) => r.filter((x) => /^(Invoices|Stopped for review|Stopped as fraud or duplicate|Waiting for a new supplier|Stopped by other checks)\b/.test(x) && x.split("|").length === 4);
    expect(table(rows.shadow!)).toHaveLength(5);
    expect(table(rows.pilot!)).toEqual(table(rows.shadow!));
    expect(table(rows.exit!)).toEqual(table(rows.shadow!));
    expect(table(rows.shadow!)).toContain(`Stopped for review Purser's checks stopped it for a person|${C.yours.held_for_review}|${C.practice.held_for_review}|${C.all.held_for_review}`);
    // The exit report's groups and the pilot page's step say the same counts with the same words.
    expect(rows.exit).toContain(`Invoices|${C.yours.invoices}|${C.practice.invoices}`);
    expect(rows.exit).toContain(`Stopped for review|${C.yours.held_for_review}|${C.practice.held_for_review}`);
    expect(rows.exit).toContain(`Stopped as fraud or duplicate|${C.yours.stopped}|${C.practice.stopped}`);
    expect(rows.pilot!.join("\n")).toContain(`${C.all.invoices} invoices · ${C.all.held_for_review} stopped for review, ${C.all.stopped} of them as fraud or duplicate`);
    // Released is not invoices: where they differ, the pages say how many were not filed and why.
    const R = (prog as unknown as { practice_released: { released: number; filed: number; not_filed: number } }).practice_released;
    expect(R.released).toBe(R.filed + R.not_filed);
    const said = R.not_filed ? `${R.filed} filed as invoices, ${R.not_filed} not filed` : `${R.filed} filed as invoices`;
    expect(rows.exit!.join("\n")).toContain(said);
    expect(rows.pilot!.join("\n")).toContain(said);
    // The period, once, in the same words on both pilot pages.
    const period = (r: string[]) => r.find((x) => x.startsWith("Started "));
    expect(period(rows.pilot!)).toMatch(/^Started \S+ · \d+ real days? · practice schedule at 10x: day \d+ of 30$/);
    expect(period(rows.exit!)).toBe(period(rows.pilot!));
  });

  it("follows each fraud case to where it stands, says the ones not stopped exactly, and counts a pass as a miss", async () => {
    const prog = (await c.req("GET", "/v1/pilot/program", { key: P.session })).json as unknown as Prog;
    const F = prog.fraud as { sent: number; outcomes: Record<string, number>; not_released: number; missed: number; paid: number; cases: { outcome: string; status: string | null; words: string }[] };
    expect(F.sent).toBeGreaterThan(0);
    expect(Object.values(F.outcomes).reduce((a, b) => a + b, 0)).toBe(F.sent);
    expect(F.cases).toHaveLength(F.sent);
    for (const k of F.cases) expect(k.words).toBe(FRAUD_WORDS[k.outcome as keyof typeof FRAUD_WORDS]);
    // Nothing was paid in the pilot: no case is called paid; one called paid would have the status paid.
    expect(F.paid).toBe(0);
    for (const k of F.cases) expect(k.outcome === "paid").toBe(k.status === "paid");
    expect(F.missed).toBe(F.outcomes.passed! + F.outcomes.paid!);
    expect(F.outcomes.stopped).toBeGreaterThan(0);
    // The plan holds more fraud cases than were sent at day 13 of 30: those are said as not released yet.
    expect(F.not_released).toBeGreaterThan(0);
    expect(prog.stopped_cases.fraud_sent).toBe(F.sent);
  });

  it("states the period once: the start, the calendar day as of the server's clock, and the schedule's own day", async () => {
    const prog = (await c.req("GET", "/v1/pilot/program", { key: P.session })).json as unknown as Prog;
    expect(prog.period).toMatchObject({ started_at: prog.started_at, as_of: c.clock.now.toISOString(), schedule_day: prog.pilot_day, schedule_days: 30, pace: "10x" });
    expect(prog.period.day).toBe(Math.floor((c.clock.now.getTime() - Date.parse(prog.started_at)) / DAY) + 1);
    // The exit report and the pilot page both write the period with the same function, never the browser's clock.
    const html = consolePage("n0nce", { origin: ORIGIN, rpId: RP, mailDomain: "" });
    expect(html).toContain("const vxPeriod=(p)=>");
    expect(html).not.toContain("day(new Date().toISOString())");
    expect(PILOT_JS).toContain("vxPeriod(P.period)");
  });

  it("guides the CFO to one invoice to sign on its own page, and approves nothing itself", async () => {
    const prog = (await c.req("GET", "/v1/pilot/program", { key: P.session })).json as unknown as Prog;
    const N = prog.steps.sign.next as { invoice_id: string; step: string; group: string; total_cents: number | null } | null;
    expect(N).not.toBeNull();
    expect(["sign", "file_then_sign"]).toContain(N!.step);
    expect(prog.steps.sign.signed).toBe(0);
    const inv = await c.env.sql.first<{ status: string; body_json: string }>("SELECT status, body_json FROM invoices WHERE tenant_id = ? AND id = ?", [P.id, N!.invoice_id]);
    expect(inv!.status === "waiting_cfo" || (inv!.status === "ready" && JSON.parse(inv!.body_json).payable === true)).toBe(true);
    // The step is a link to the invoice's page; the page holds no approve call and no other way to approve.
    expect(PILOT_JS).toContain("a.href='#/invoices/'+encodeURIComponent(N.invoice_id)");
    expect(PILOT_JS).not.toMatch(/\/approve|\/pay'|method:'POST',body:\{proposal/);
    // Nothing was approved by reading it.
    expect((await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM audit_rows WHERE tenant_id = ? AND event = 'proposal.approved'", [P.id]))!.n).toBe(0);
  });
});

describe("what the company brings stays data", () => {
  let c: TestCloud, F: TestTenant;
  beforeAll(async () => { c = testCloud(); F = await c.tenant("formula-co"); }, 60_000);
  afterAll(() => c.close());

  it("keeps names and invoice numbers that start with = + - @ as plain text in every answer and on every page", async () => {
    const evil = ["=HYPERLINK(\"http://evil.example\")", "+cmd|' /C calc'!A0", "-2+3", "@SUM(1+1)"];
    const csv = ["name,iban,country", ...evil.map((n, i) => `"${n.replace(/"/g, '""')}",${String(4300 + i)},NL`)].join("\n");
    expect((await c.req("POST", "/v1/suppliers/import", { key: F.session, headers: await up(c, F), body: { csv } })).status).toBe(200);
    const pay = ["invoice_no,amount,date", ...evil.map((n, i) => `"${n.replace(/"/g, '""')}",${10 + i},2026-11-20`)].join("\n");
    expect((await c.req("POST", "/v1/shadow/import", { key: F.session, headers: await up(c, F), body: { csv: pay } })).status).toBe(200);
    for (const [i, n] of evil.entries()) {
      const body = { id: `AP-F${i}`, vendor: n, invoice_no: n, currency: "EUR", total: "10.00", status: "ready", findings: [], received_at: "2026-11-02T09:00:00Z" };
      await c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, '2026-12-31', 'EUR', '10.00', 'ready', ?, '2026-11-02T09:00:00Z', '2026-11-02T09:00:00Z', 1, ?, 'x')",
        [F.id, `AP-F${i}`, n, n, H(String(i)), JSON.stringify(body)]);
    }
    // Stored and answered exactly as given: text, never evaluated or rewritten (a spreadsheet export escapes it).
    const sup = (await c.req("GET", "/v1/suppliers/summary", { key: F.session })).json as unknown as { items: { name: string }[] };
    for (const n of evil) expect(sup.items.map((x) => x.name)).toContain(n);
    const sh = (await c.req("GET", "/v1/shadow/decisions", { key: F.session })).json as unknown as { items: { vendor: string; invoice_no: string; did: string }[] };
    for (const n of evil) expect(sh.items.find((x) => x.invoice_no === n)).toMatchObject({ vendor: n, did: "csv_paid" });
    // On the page: set as text only; the pages' scripts never write markup.
    for (const js of [SHADOW_JS, EXIT_JS, PILOT_JS]) expect(js).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
    const pages = renderPages({ "/v1/shadow/decisions": sh }, { scopes: ["read"] }) as unknown as { run(name: string, fn: string): Promise<void>; roots: Record<string, FakeEl> };
    await pages.run("shadow", "shadowView");
    const text = rowsOf(pages.roots.shadow!).join("\n");
    for (const n of evil) expect(text).toContain(n);
    // The approvals register's CSV, the one spreadsheet export, makes each such cell inert.
    const html = consolePage("n0nce", { origin: ORIGIN, rpId: RP, mailDomain: "" });
    expect(html).toContain(CSV_QUOTED_JS);
  });

  it("purges the pilot's tables with a closed company, and only that company's", async () => {
    const O = await c.tenant("other-formula-co");
    for (const t of [F, O]) {
      await c.env.sql.run("INSERT INTO pilot_program (tenant_id, id, pace, total, released, manual_minutes, updated_at) VALUES (?, 'main', 'realtime', 100, 0, 12, '2026-11-01T00:00:00Z')", [t.id]);
      await c.env.sql.run("INSERT INTO pilot_releases (tenant_id, seq, released_at, scenario, fraud, filed, invoice_id) VALUES (?, 0, '2026-11-01T00:00:00Z', 'clean', 0, 'email', 'AP-1')", [t.id]);
      await c.env.sql.run("INSERT INTO claude_reads (tenant_id, doc, reader, started_at) VALUES (?, 'abcdef0123456789', 'claude', '2026-11-01T00:00:00Z')", [t.id]);
      await c.env.sql.run("INSERT INTO sandbox_generated (tenant_id, invoice_id, scenario, fraud, at) VALUES (?, 'AP-2', 'clean', 0, '2026-11-01T00:00:00Z')", [t.id]);
    }
    expect((await c.req("POST", "/v1/close", { key: F.key })).status).toBe(200);
    const purged = await purgeExpired(c.env.sql, c.env.blobs, new Date(c.clock.now.getTime() + 400 * DAY));
    expect(purged).toContain(F.id);
    expect(purged).not.toContain(O.id);
    for (const table of ["pilot_program", "pilot_releases", "claude_reads", "sandbox_generated", "supplier_list", "shadow_marks"]) {
      expect((await c.env.sql.all(`SELECT 1 FROM ${table} WHERE tenant_id = ?`, [F.id])).length, table).toBe(0);
    }
    for (const table of ["pilot_program", "pilot_releases", "claude_reads", "sandbox_generated"]) {
      expect((await c.env.sql.all(`SELECT 1 FROM ${table} WHERE tenant_id = ?`, [O.id])).length, table).toBe(1);
    }
    expect(LAZY_TENANT_TABLES).toEqual(expect.arrayContaining(["pilot_program", "pilot_releases", "claude_reads", "sandbox_generated"]));
  });
});

describe("the migrations", () => {
  it("use each number once, the pilot's after next-8's 0029 to 0031", () => {
    const files = readdirSync("cloud/migrations").filter((f) => f.endsWith(".sql"));
    const numbers = files.map((f) => f.slice(0, 4));
    // Each number once, but for the two 0002s that shipped before this rule (0002_edge.sql and 0002_try_extras.sql).
    expect(numbers.filter((n, i) => numbers.indexOf(n) !== i)).toEqual(["0002"]);
    expect(files.filter((f) => f.startsWith("0002_"))).toEqual(["0002_edge.sql", "0002_try_extras.sql"]);
    expect(files.filter((f) => f.startsWith("0032_"))).toEqual(["0032_pilot_logic.sql"]);
    expect(files.some((f) => f.includes("pilot_logic") && !f.startsWith("0032_"))).toBe(false);
    expect(readFileSync("cloud/migrations/0001_init.sql", "utf8")).toContain("0032_pilot_logic.sql");
  });
});

describe("a pilot company's menu", () => {
  const html = consolePage("n0nce", { origin: ORIGIN, rpId: RP, mailDomain: "" });
  // 21 Dec 2026 (the owner's design): one menu for every company, in five short groups. A pilot has "Your pilot" in it.
  it("is the same menu as every company's, with its own pilot in it and nothing tucked away", () => {
    expect(html).not.toContain("data-more");
    expect(html).not.toContain("pilot-nav");
    // The pilot's page shows for every company that tries Purser (27 Dec 2026: with a pilot key too, before its agreement).
    expect(html).toMatch(/<a href="#\/pilot" data-tab="pilot" data-t="cs\.nav\.pilot" hidden>/);
    expect(html).toContain("show('pilot',!!sb&&!!CFG.engine)");
  });

  it("the suppliers page says 'not on file' once per row", () => {
    expect(html).not.toContain("s.on_file?null:el('span','vx-sub',suw('not_on_file'))");
    expect(html.split("'not_on_file')")).toHaveLength(2); // drawn in one place; the row itself: test/console-thread.test.ts
  });
});
