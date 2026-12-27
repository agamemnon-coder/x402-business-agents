// Pilot keys (23 Dec 2026): a pilot key is a sandbox company's start key, and this is what the platform operator sees of
// it afterwards (cloud/src/pilotKeyProgress.ts): steps, counts and times, never what is in an invoice.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runInNewContext } from "node:vm";
import { consolePage } from "../cloud/src/console.js";
import { KEY_WORDS, PILOT_KEYS_JS } from "../cloud/src/consolePilotKeys.js";
import { SIGNIN_JS } from "../cloud/src/consoleSignIn.js";
import { AUDIT_STEPS, SECURITY_STEPS, STEP_WORDS } from "../cloud/src/pilotKeyProgress.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ADMIN_TOKEN, ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

type P = { id: string; slug: string; name: string; key_until: string | null; started_at: string | null; invoices: number; held: number; signed: number; paid: number; last_seen: string | null; claude_micros: number };
type Proposal = { id: string; terms_sha256: string; challenge: string };
let c: TestCloud, A: TestTenant, B: TestTenant, unused = "";
const phone = new FakeAuthenticator("platform");
const list = async (key: string | null = ADMIN_TOKEN) => c.req("GET", "/v1/admin/progress", { key });
const of = async (id: string) => ((await list()).json.companies as P[]).find((x) => x.id === id);
const steps = async (id: string) => (await c.req("GET", `/v1/admin/progress/${id}`, { key: ADMIN_TOKEN })).json.steps as { at: string; what: string; n: number }[];

beforeAll(async () => {
  c = testCloud({ engine: true });
  A = await c.tenant("key-one", { sandbox: true });
  B = await c.tenant("ordinary");
  const made = await c.req("POST", "/v1/admin/tenants", { key: ADMIN_TOKEN, body: { slug: "pilot-02-abcdef", name: "Pilot 02", owner: { display_name: "Pilot 02" }, language: "en", sandbox: true } });
  expect(made.status, JSON.stringify(made.json)).toBe(201);
  unused = (made.json.tenant as { id: string }).id;
}, 60_000);
afterAll(() => c.close());

describe("the operator's progress window", () => {
  it("shows a key nobody used yet, with the day it stops working", async () => {
    expect(await of(unused)).toMatchObject({ slug: "pilot-02-abcdef", started_at: null, invoices: 0, signed: 0, paid: 0, last_seen: null });
    expect((await of(unused))!.key_until).toMatch(/^\d{4}-/);
    expect(await steps(unused)).toEqual([]);
  });

  it("follows one company: passkey made, invoices made, one signed with Face ID and paid", async () => {
    expect((await c.req("POST", "/v1/sandbox/generate", { key: A.session, body: { pack: "mixed", n: 8, seed: "s1" } })).status).toBe(201);
    const before = (await of(A.id))!;
    expect(before).toMatchObject({ key_until: null, invoices: 8, signed: 0, paid: 0 });
    expect(before.held).toBeGreaterThan(0);
    expect(before.started_at).toBeTruthy();

    const start = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
    expect((await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
    const ready = (await c.env.sql.all<{ id: string }>("SELECT id FROM invoices WHERE tenant_id = ? AND status = 'ready' ORDER BY id", [A.id]))[0]!;
    const filed = await c.req("POST", `/v1/engine/invoices/${ready.id}/pay`, { key: A.session });
    expect(filed.status, JSON.stringify(filed.json)).toBe(200);
    const p = filed.json.proposal as Proposal;
    const signed = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: A.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: 1 }) } });
    expect(signed.status, JSON.stringify(signed.json)).toBe(200);
    await c.req("POST", "/v1/engine/sync", { key: A.session });

    expect(await of(A.id)).toMatchObject({ invoices: 8, signed: 1, paid: 1 });
    const said = (await steps(A.id)).map((s) => s.what);
    for (const w of ["passkey", "made", "asked", "signed", "paid"]) expect(said, w).toContain(w);
    expect((await steps(A.id)).find((s) => s.what === "made")!.n).toBe(8);
  }, 60_000);

  it("says what Claude cost for this company alone, and nothing for one that cost nothing", async () => {
    await c.env.sql.run("INSERT INTO try_spend (scope, micros) VALUES (?, 123456), ('co:t_somebodyelse', 999999), ('all', 5000000)", [`co:${A.id}`]);
    expect((await of(A.id))!.claude_micros).toBe(123456); expect((await of(unused))!.claude_micros).toBe(0);
    await c.env.sql.run("DELETE FROM try_spend WHERE scope IN (?, 'co:t_somebodyelse', 'all')", [`co:${A.id}`]);
  });

  it("never says what is in an invoice: no supplier, number, amount, account or person", async () => {
    const said = JSON.stringify([(await of(A.id)), await steps(A.id)]);
    const rows = await c.env.sql.all<{ vendor: string; invoice_no: string; total: string }>("SELECT vendor, invoice_no, total FROM invoices WHERE tenant_id = ?", [A.id]);
    expect(rows.length).toBe(8);
    for (const r of rows) for (const v of [r.vendor, r.invoice_no, r.total]) expect(said, v).not.toContain(v);
    expect(said).not.toMatch(/u_[A-Za-z0-9]{6}|[A-Z]{2}\d{2}[A-Z0-9]{8}/);
    for (const s of await steps(A.id)) expect(Object.keys(s).sort()).toEqual(["at", "n", "what"]);
  });

  it("leaves out an event that is not on the list, whatever it is called", async () => {
    await c.env.sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, 'se_x1', ?, 'Secret Supplier BV', 'x', '{}')", [A.id, c.clock.now.toISOString()]);
    expect(JSON.stringify(await steps(A.id))).not.toContain("Secret");
    for (const w of [...Object.values(AUDIT_STEPS), ...Object.values(SECURITY_STEPS)]) expect(STEP_WORDS).toContain(w);
  });

  it("two hundred newer trials do not push the pilot keys off the list", async () => {
    for (let i = 0; i < 205; i++) {
      const id = `t_try_${i.toString(16).padStart(16, "0")}`;
      await c.env.sql.run("INSERT INTO tenants (id, slug, name, created_at) VALUES (?, ?, 'Trial', '2099-01-01T00:00:00.000Z')", [id, `try-${i}`]);
      await c.env.sql.run("INSERT INTO company_modes (tenant_id, id, sandbox, set_at, set_by) VALUES (?, 'main', 1, '2099-01-01T00:00:00.000Z', 'test')", [id]);
    }
    const ids = ((await list()).json.companies as P[]).map((x) => x.id);
    expect(ids).toEqual(expect.arrayContaining([A.id, unused]));
    expect(ids.some((id) => id.startsWith("t_try_"))).toBe(false);
  });

  it("never lists or opens a company that is not a sandbox, one that does not exist, or a closed one", async () => {
    expect(await of(B.id)).toBeUndefined();
    for (const id of [B.id, "t_nobodyhere", "x' OR 1=1"]) expect((await c.req("GET", `/v1/admin/progress/${encodeURIComponent(id)}`, { key: ADMIN_TOKEN })).status, id).toBe(404);
    await c.env.sql.run("UPDATE tenants SET closed_at = ? WHERE id = ?", [c.clock.now.toISOString(), unused]);
    expect(await of(unused)).toBeUndefined();
    expect((await c.req("GET", `/v1/admin/progress/${unused}`, { key: ADMIN_TOKEN })).status).toBe(404);
    await c.env.sql.run("UPDATE tenants SET closed_at = NULL WHERE id = ?", [unused]);
  });

  it("answers the platform operator only: a company's own owner, key or nobody gets a 401", async () => {
    for (const key of [A.session, A.key, B.session, null]) for (const path of ["/v1/admin/progress", `/v1/admin/progress/${A.id}`]) expect((await c.req("GET", path, { key })).status).toBe(401);
  });
});

describe("the page: names, steps and what a pasted key may be", () => {
  const load = (NL = false) => runInNewContext(`${PILOT_KEYS_JS};({pkNext,pkSteps,pkAgo,pkOrder,PK_IC,pkUsd})`, { NL, stamp: (x: string) => `on ${x.slice(0, 10)}`, Date }) as {
    pkNext(s: string[], n: number, r: () => string): { name: string; slug: string }[]; pkSteps(c: object): { k: string; done: boolean; n: number | null }[]; pkAgo(iso: string, now: number): string; pkOrder<T>(c: T[]): T[]; PK_IC: Record<string, string>; pkUsd(m: number): string;
  };
  it("counts on from the highest key there is, and never reuses an address", () => {
    expect(load().pkNext(["pilot-02-abcdef", "pilot-09-qwerty", "pilot-99", "jansen-bv"], 2, () => "aaaaaa")).toEqual([{ name: "Pilot 10", slug: "pilot-10-aaaaaa" }, { name: "Pilot 11", slug: "pilot-11-aaaaaa" }]);
    expect(load().pkNext([], 10, () => "bbbbbb").map((k) => k.name).at(-1)).toBe("Pilot 10");
  });
  it("says a cost in dollars and cents, and never nothing for a cost that is there", () => {
    for (const [m, usd] of [[0, "$0.00"], [1, "$0.01"], [123_456, "$0.13"], [2_500_000, "$2.50"]] as const) expect(load().pkUsd(m)).toBe(usd);
  });
  it("puts the people who are in first, the last seen on top, then the unused keys by name", () => {
    const k = (name: string, started_at: string | null, last_seen: string | null) => ({ name, started_at, last_seen });
    expect(load().pkOrder([k("Pilot 03", null, null), k("Pilot 02", "a", "2026-12-23T10:00:00Z"), k("Pilot 01", null, null), k("Pilot 04", "a", "2026-12-23T11:00:00Z")]).map((x) => x.name)).toEqual(["Pilot 04", "Pilot 02", "Pilot 01", "Pilot 03"]);
  });
  it("says every step the cloud may send, in both languages, and draws no other", () => {
    expect(Object.keys(load().PK_IC).sort()).toEqual([...STEP_WORDS].sort());
    for (const w of STEP_WORDS) for (const lang of ["en", "nl"] as const) expect((KEY_WORDS[lang] as Record<string, string>)[`d_${w}`], `${lang} ${w}`).toBeTruthy();
    expect(Object.keys(KEY_WORDS.nl)).toEqual(Object.keys(KEY_WORDS.en));
  });
  it("ticks a step only when it happened", () => {
    expect(load().pkSteps({ started_at: null, invoices: 0, signed: 0, paid: 0 }).map((s) => s.done)).toEqual([false, false, false, false]);
    expect(load().pkSteps({ started_at: "2026-12-23T10:00:00Z", invoices: 6, signed: 1, paid: 0 })).toEqual([{ k: "s1", done: true, n: null }, { k: "s2", done: true, n: 6 }, { k: "s3", done: true, n: 1 }, { k: "s4", done: false, n: null }]);
    const now = Date.parse("2026-12-23T12:00:00Z");
    expect(["2026-12-23T11:59:40Z", "2026-12-23T11:15:00Z", "2026-12-23T09:00:00Z", "2026-12-22T11:00:00Z", "2026-12-01T11:00:00Z"].map((x) => load().pkAgo(x, now))).toEqual(["just now", "45 min ago", "3 h ago", "yesterday", "on 2026-12-01"]);
  });
  it("takes the key alone or the whole link it came in, and nothing else out of a link", () => {
    const src = /const keyOf=.*\n/.exec(SIGNIN_JS)![0], keyOf = runInNewContext(`${src};keyOf`) as (v: unknown) => string, k = "pck_abcdefghij0123456789";
    for (const v of [k, `  ${k}\n`, `https://app.purseragent.com/#/start?c=pilot-01-abcdef&k=${k}&l=en`, `https://app.purseragent.com/#/start?c=x&k=${k}`]) expect(keyOf(v), v).toBe(k);
    for (const v of ["", null, "hello", "https://x.example/?k=<script>"]) expect(keyOf(v)).not.toMatch(/^pck_/);
  });
  it("makes test companies only: the keys and the form both ask for a sandbox", () => {
    expect(PILOT_KEYS_JS).toContain("language:lang.value,sandbox:true}");
    expect(PILOT_KEYS_JS).not.toMatch(/localStorage|sessionStorage|pilot:true/);
    expect(consolePage("n", { origin: ORIGIN, rpId: RP, mailDomain: "" })).toContain("sandbox:true,pilot:nPilot.checked");
  });
});
