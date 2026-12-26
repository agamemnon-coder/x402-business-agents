// Two names on one browser (cloud/src/sameBrowser.ts; P01-008): when both signatures of a four-eyes payment come from the same
// browser within twelve hours, every owner and CFO is told and the payment says so. It tells and never blocks. The engine
// here is a stand-in that takes every signature (the real one is tested elsewhere): what is tested is what the cloud makes of it.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EngineApi } from "../cloud/src/engine/api.js";
import { APPROVAL_BROWSERS_SCHEMA, BROWSER_HEADER, BROWSER_MARK_JS, ONE_BROWSER_MS, pruneApprovalBrowsers } from "../cloud/src/sameBrowser.js";
import { addPerson, signIn, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const LAPTOP = "A".repeat(22), PHONE = "b".repeat(22);
let c: TestCloud, t: TestTenant, ann: TestPerson, answer: string, mails: { to: string; text: string; subject: string }[];

const approve = (session: string, id: string, mark: string | null) => c.req("POST", `/v1/engine/proposals/${id}/approve`, { key: session, headers: { "user-agent": "Mozilla/5.0 Chrome/140", "cf-connecting-ip": "203.0.113.5", ...(mark ? { [BROWSER_HEADER]: mark } : {}) },
  body: { terms_sha256: "a".repeat(64), credential: { id: `key-of-${session.slice(-6)}`, rawId: "x", type: "public-key", response: { clientDataJSON: "x", authenticatorData: "x", signature: "x" } } } });
const told = () => c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'approval.one_browser'", [t.id]);
const shown = async (id: string) => ((await c.req("GET", `/v1/engine/proposals/${id}`, { key: t.session })).json.proposal as { one_browser?: boolean }).one_browser === true;

beforeEach(async () => {
  c = testCloud(); mails = []; answer = "cosigned";
  t = await c.tenant("acme");
  ann = await addPerson(c, "acme", t.session, "owner", "Ann");
  t.session = await signIn(c, "acme", t.ownerPasskey);
  await c.env.sql.run("UPDATE users SET email = id || '@acme.example' WHERE tenant_id = ?", [t.id]);
  c.env.alerts = { email: { send: async (m: { to: string; text: string; subject: string }) => { mails.push(m); return { ok: true, id: "x" }; } } } as never;
  const engine = { proposal: async (id: string) => ({ id, kind: "payment", status: "PENDING_APPROVAL", terms_sha256: "a".repeat(64), facts: [], warnings: [] }), approve: async () => ({ status: answer, message: "ok" }), status: async () => ({}), sync: async () => ({}), policyWaits: async () => [], invoices: async () => [] };
  c.env.engine = () => new Proxy(engine, { get: (o, k) => (o as Record<string | symbol, unknown>)[k] ?? (async () => null) }) as unknown as EngineApi;
});
afterEach(() => c.close());

describe("two signatures of one payment", () => {
  it("by two people on two devices: no word, and nothing beside the payment", async () => {
    expect((await approve(t.session, "P-0001", LAPTOP)).status).toBe(200);
    answer = "approved";
    expect((await approve(ann.session, "P-0001", PHONE)).status).toBe(200);
    expect([await told(), await shown("P-0001")]).toEqual([[], false]);
  });

  it("by two names on one browser: one event and one notice to every owner, the payment says so, and it is approved all the same", async () => {
    await approve(t.session, "P-0001", LAPTOP);
    answer = "approved";
    const second = await approve(ann.session, "P-0001", LAPTOP);
    expect([second.status, second.json.status]).toEqual([200, "approved"]);
    await approve(ann.session, "P-0001", LAPTOP);
    const rows = await told();
    expect(rows.map((r) => JSON.parse(r.detail_json) as object)).toEqual([expect.objectContaining({ proposal: "P-0001", signed_by: ann.id, signed_before_by: t.owner })]);
    expect(await shown("P-0001")).toBe(true);
    expect(await shown("P-0002")).toBe(false);
    const notice = mails.filter((m) => m.subject.includes("same browser"));
    expect(notice.map((m) => m.to).sort()).toEqual([`${ann.id}@acme.example`, `${t.owner}@acme.example`].sort());
    for (const text of [...notice.map((m) => m.text), rows[0]!.detail_json]) expect(text).not.toMatch(/203\.0\.113|Mozilla|Chrome|https?:|AAAAAA/);
    // What is kept is no mark anybody could match with the browser's own.
    expect(JSON.stringify(await c.env.sql.all("SELECT * FROM approval_browsers"))).not.toContain(LAPTOP);
  });

  it("the same person twice, a signature that was refused, one a day later, and a browser that sends no mark or nonsense: no word", async () => {
    await approve(t.session, "P-0001", LAPTOP); await approve(t.session, "P-0001", LAPTOP);
    answer = "refused"; await approve(ann.session, "P-0001", LAPTOP);
    answer = "cosigned";
    await approve(ann.session, "P-0001", null);
    await approve(t.session, "P-0002", "short"); await approve(ann.session, "P-0002", "short");
    await approve(t.session, "P-0003", LAPTOP);
    c.clock.now = new Date(c.clock.now.getTime() + ONE_BROWSER_MS + 1000);
    await approve(await signIn(c, "acme", ann.passkey), "P-0003", LAPTOP);
    expect(await told()).toEqual([]);
  });

  it("another company's payment with the same number is another payment, and a failure to compare stops nothing", async () => {
    const b = await c.tenant("bravo");
    await approve(t.session, "P-0001", LAPTOP); await approve(b.session, "P-0001", LAPTOP);
    expect(await c.env.sql.all("SELECT 1 FROM security_events WHERE kind = 'approval.one_browser'")).toEqual([]);
    const run = c.env.sql.run;
    c.env.sql.run = async (q, p) => { if (q.includes("approval_browsers")) throw new Error("D1 is away"); return run(q, p); };
    try { expect((await approve(ann.session, "P-0001", LAPTOP)).status).toBe(200); } finally { c.env.sql.run = run; }
  });

  it("the page makes its mark once, at random, and it goes after 30 days here; the migration has the same table", async () => {
    const kept = new Map<string, string>(), page = () => new Function("localStorage", "crypto", "b64u", `${BROWSER_MARK_JS} return brMark();`)({ getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } }, crypto, (b: Uint8Array) => Buffer.from(b).toString("base64url")) as string;
    const one = page();
    expect(one).toMatch(/^[\w-]{22}$/);
    expect(page()).toBe(one);
    kept.clear();
    expect(page()).not.toBe(one);
    await approve(t.session, "P-0001", LAPTOP);
    expect(await pruneApprovalBrowsers(c.env.sql, new Date(c.clock.now.getTime() + 29 * 86_400_000))).toBe(0);
    expect(await pruneApprovalBrowsers(c.env.sql, new Date(c.clock.now.getTime() + 31 * 86_400_000))).toBe(1);
    for (const f of ["0156_key_kinds_and_places", "0001_init"]) expect(readFileSync(`cloud/migrations/${f}.sql`, "utf8")).toContain(`${APPROVAL_BROWSERS_SCHEMA};`);
  });
});
