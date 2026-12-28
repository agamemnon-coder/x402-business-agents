// Who asked for a pilot, on the operator's page (28 Dec 2026): the website's real desk (worker/src/pilotDesk.ts) behind the
// real link (worker/src/pilotInbox.ts), asked by Purser Cloud's admin routes (cloud/src/pilotAsks.ts). Refusals first.
import Database from "better-sqlite3";
import { runInNewContext } from "node:vm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { newAdminKey } from "../cloud/src/adminKeys.js";
import { ADMIN_STEP_UP_ALWAYS } from "../cloud/src/adminPasskeys.js";
import { MAIL_ROUTES } from "../cloud/src/adminMail.js";
import { ASK_WORDS, LET_IN, PILOT_ASKS_JS } from "../cloud/src/consolePilotAsks.js";
import type { PilotInboxPort } from "../cloud/src/pilotAsks.js";
import { PILOT_ASKS_URL, PILOT_REQUEST_PATH, pilotReply } from "../src/business/pilotRequest.js";
import { PilotDesk } from "../worker/src/pilotDesk.js";
import { askDesk } from "../worker/src/pilotInbox.js";
import { ADMIN_TOKEN, testCloud, type TestCloud } from "./support/cloud.js";
import { sqlOver } from "./support/trySign.js";

const SITE = "https://kit11.example.workers.dev", KEY = "k".repeat(40), LIST = "/v1/admin/pilot-requests";
let c: TestCloud, desk: PilotDesk, mails: string[], took: { ok: boolean; error?: string }, asked: { path: string; auth: string | null }[];
const clouds: TestCloud[] = [];
afterAll(() => { for (const x of clouds) x.close(); });
beforeEach(() => {
  mails = []; took = { ok: true }; asked = [];
  desk = new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: "relay-token", inboxKey: KEY, log: () => {}, channels: { channels: ["email"], problems: [] },
    confirm: async (to) => { mails.push(to); return { channel: "email", ok: took.ok, status: 0, error: took.error ?? null }; } });
  const port: PilotInboxPort = { ask: (a) => askDesk((r) => { asked.push({ path: new URL(r.url).pathname, auth: r.headers.get("authorization") }); return desk.fetch(r); }, KEY, a) };
  c = testCloud(); clouds.push(c); c.env.pilotInbox = port;
});
let n = 0;
async function form(x: object = {}): Promise<string> {
  const r = await desk.fetch(new Request(`${SITE}${PILOT_REQUEST_PATH}`, { method: "POST", headers: { "content-type": "application/json", origin: SITE, "cf-connecting-ip": `198.51.100.${++n}` }, body: JSON.stringify({ name: "Ada Jansen", email: `ada${n}@northwind.example`, ...x }) }));
  expect(r.status).toBe(201);
  return ((await r.json()) as { reference: string }).reference;
}
const list = async (key: string | null = ADMIN_TOKEN) => c.req("GET", LIST, { key });
const post = (ref: string, body: object, key: string | null = ADMIN_TOKEN) => c.req("POST", `${LIST}/${ref}`, { key, body });
type Row = { reference: string; name: string; email: string; status: string; confirmation?: { sent: boolean; error?: string } };

describe("who may not", () => {
  it("nobody without an admin key, no company's owner, and no key without the scope: the desk is not even asked", async () => {
    const ref = await form(), t = await c.tenant("northwind"), k = async (scopes: ("read" | "tenants")[]) => { const x = await newAdminKey({ id: `max-${scopes[0]}`, scopes, days: 30, now: c.clock.now }); c.env.adminKeys = [c.env.adminKeys, x.entry].filter(Boolean).join(","); return x.key; };
    const read = await k(["read"]), make = await k(["tenants"]);
    for (const key of [null, "junk", t.key, t.session]) for (const [m, p, b] of [["GET", LIST], ["POST", `${LIST}/${ref}`, { status: "done" }], ["GET", `${LIST}/${ref}/invoice`], ["POST", `${LIST}/${ref}/erase`, { confirmed: true }]] as const)
      expect([401, 403], `${m} ${p}`).toContain((await c.req(m, p, { key, ...(b ? { body: b } : {}) })).status);
    expect((await list(make)).status).toBe(403);
    expect((await post(ref, { status: "done" }, read)).status).toBe(403);
    expect((await c.req("POST", `${LIST}/${ref}/erase`, { key: read, body: { confirmed: true } })).status).toBe(403);
    expect(asked).toEqual([]);
    expect((await list(read)).status).toBe(200);
  });
  it("deleting one and taking a stranger's file ask for Face ID, always; a code by e-mail reads and answers only", () => {
    for (const r of [`GET ${LIST}/{reference}/invoice`, `POST ${LIST}/{reference}/erase`]) { expect(ADMIN_STEP_UP_ALWAYS.has(r)).toBe(true); expect(MAIL_ROUTES.has(r)).toBe(false); }
    expect(MAIL_ROUTES.has(`GET ${LIST}`) && MAIL_ROUTES.has(`POST ${LIST}/{reference}`)).toBe(true);
  });
  it("the link offers its five questions and nothing else of the desk: no other path, no made-up reference", async () => {
    const seen: string[] = [], to = async (r: Request) => { seen.push(r.url); return Response.json({}); };
    for (const a of [null, {}, { op: "growth" }, { op: "__proto__", reference: "PR-ABCDEFGHJK" }, { op: "erase" }, { op: "erase", reference: "x@y.example" }, { op: "invoice", reference: "PR-ABCDEFGHJK&x=1" }, { op: "status", reference: "PR-ABCDEFGHJK", status: "paid" }])
      expect((await askDesk(to, KEY, a)).status, JSON.stringify(a)).toBe(400);
    expect(seen).toEqual([]);
  });
  it("a body that is not one of the two things, and a reference that is none", async () => {
    const ref = await form(); asked = [];
    for (const b of [{}, { status: "paid" }, { confirm: false }, { status: "done", confirm: true }, { status: "done", email: "other@x.example" }]) expect((await post(ref, b)).status, JSON.stringify(b)).toBe(400);
    expect((await post("PR-1", { status: "done" })).status).toBe(404);
    expect((await c.req("POST", `${LIST}/${ref}/erase`, { key: ADMIN_TOKEN, body: { confirmed: true } })).json.code).toMatch(/^admin_(named_key|passkey|step_up)/);
    expect(asked).toEqual([]);
    expect((await post("PR-ABCDEFGHJK", { status: "done" })).status).toBe(404);
  });
});

describe("the desk is away", () => {
  it("says so, never that nobody asked, and never what went wrong inside", async () => {
    delete c.env.pilotInbox;
    expect(await list()).toMatchObject({ status: 503, json: { code: "pilot_inbox_unset" } });
    for (const ask of [async () => { throw new Error(`secret ${KEY}`); }, async () => ({ status: 401, body: { error: "the key is missing or wrong" } }), async () => ({ status: 200, body: "<html>" }), async () => ({ status: 200, body: null })]) {
      c.env.pilotInbox = { ask };
      const r = await list();
      expect(r).toMatchObject({ status: 503, json: { code: "pilot_inbox_away" } });
      expect(JSON.stringify(r.json)).not.toMatch(/secret|kkkk|key is missing/);
    }
  });
  it("a row of another shape is counted, and only the named fields come through", async () => {
    c.env.pilotInbox = { ask: async () => ({ status: 200, body: { requests: [{ reference: "PR-ABCDEFGHJK", name: "A".repeat(999), email: "a@b.example", received_at: "2026-12-28T07:00:00.000Z", status: "new", sealed: "x", terms_accepted: { sha256: "y" } }, { reference: "nope" }], funnel: [1] } }) };
    const { json } = await list();
    expect(json).toMatchObject({ unread: 1, told_by: [], problems: [] });
    expect(json.requests).toEqual([{ reference: "PR-ABCDEFGHJK", name: "A".repeat(200), email: "a@b.example", received_at: "2026-12-28T07:00:00.000Z", status: "new" }]);
  });
});

describe("what the operator does", () => {
  it("reads who asked, with whether the mail service took the confirmation, and sends it once more", async () => {
    took = { ok: false, error: "E_RECIPIENT_PLAN_RESTRICTED" };
    const ref = await form({ residence: "Utrecht" });
    const one = async () => ((await list()).json.requests as Row[]).find((r) => r.reference === ref)!;
    expect(await one()).toMatchObject({ name: "Ada Jansen", status: "new", residence: "Utrecht", confirmation: { sent: false, error: "E_RECIPIENT_PLAN_RESTRICTED" } });
    took = { ok: true };
    expect(await post(ref, { confirm: true })).toMatchObject({ status: 200, json: { confirmation: { sent: true } } });
    expect(new Set(mails)).toEqual(new Set([(await one()).email]));
    for (let i = 0; i < 3; i++) await post(ref, { confirm: true });
    expect(await post(ref, { confirm: true })).toMatchObject({ status: 429, json: { code: "too_often" } });
    expect(mails).toHaveLength(5);
    expect(asked.every((a) => a.auth === `Bearer ${KEY}`)).toBe(true);
    expect((await list()).json.told_by).toEqual(["email"]);
  });
  it("marks one answered, and deletes one for good: the other stays, and Purser Cloud stored neither", async () => {
    const a = await form(), b = await form();
    expect(await post(a, { status: "replied" })).toMatchObject({ status: 200, json: { status: "replied" } });
    expect((await c.req("GET", `${LIST}/${a}/invoice`, { key: ADMIN_TOKEN })).status).toBeGreaterThanOrEqual(403);
    expect(((await list()).json.requests as Row[]).map((r) => [r.reference, r.status]).sort()).toEqual([[a, "replied"], [b, "new"]].sort());
    const gone = await askDesk((r) => desk.fetch(r), KEY, { op: "erase", reference: a });
    expect(gone).toMatchObject({ status: 200, body: { erased: [a] } });
    expect(((await list()).json.requests as Row[]).map((r) => r.reference)).toEqual([b]);
    for (const { name } of await c.env.sql.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")) expect(JSON.stringify(await c.env.sql.all(`SELECT * FROM "${name}"`)), name).not.toMatch(/Ada Jansen|northwind\.example/);
  });
});

describe("the page's own words", () => {
  const at = (nl = false) => { const s: Record<string, unknown> = { NL: nl, Object, String, encodeURIComponent }; runInNewContext(`${PILOT_ASKS_JS.replace(/function asksCard[\s\S]*$/, "")};this.o={paLetIn,paReply,paMailto,paWhy,paw}`, s); return s.o as { paLetIn: (r: object, k: object) => { subject: string; body: string }; paReply: (r: object) => { subject: string; body: string }; paMailto: (to: string, m: object) => string; paWhy: (c: string) => string; paw: (k: string) => string }; };
  it("the mail that lets somebody in holds their own link and which pilot it is, in either language", () => {
    for (const lang of ["en", "nl"] as const) {
      const m = at().paLetIn({ name: "Ada Jansen" }, { name: "Pilot 07", link: "https://app.example/#/start?c=x&k=pck_1&l=en", lang });
      expect(m.subject).toContain("Pilot 07"); expect(m.body).toContain("\nhttps://app.example/#/start?c=x&k=pck_1&l=en\n"); expect(m.body).toMatch(/^(Hi|Hoi) Ada,\n/); expect(m.subject + m.body).not.toMatch(/\{[a-z]+\}/);
      expect(LET_IN[lang].body).not.toMatch(/€|\bbank\b/i);
      // The link opens the company again until the first passkey is made, at the first signature (./console, POST /v1/auth/starter): the mail says no less.
      expect(LET_IN[lang].body).toContain(lang === "nl" ? "Je bent meteen binnen." : "You are in at once."); expect(LET_IN[lang].body).not.toMatch(/works once|één keer/i);
    }
  });
  it("a name that looks like a place in the text, or like more of the address, stays a name", () => {
    const { paLetIn, paReply, paMailto } = at(), r = { name: "{link} x", email: "a@b.example?bcc=all@x.example", reference: "PR-1", residence: "{first}" };
    expect(paLetIn(r, { name: "Pilot 07", link: "https://l", lang: "en" }).body).toMatch(/^Hi \{link\},/);
    expect(paReply(r).body).toContain("based in {first};");
    expect(paMailto(r.email, { subject: "a&body=b", body: "c" })).toBe("mailto:a%40b.example%3Fbcc%3Dall%40x.example?subject=a%26body%3Db&body=c");
    const plain = { name: "Ada Jansen", reference: "PR-ABCDEFGHJK", residence: "Utrecht" };
    expect(paReply(plain)).toEqual(pilotReply(plain));
  });
  it("says in words why a mail was refused, and has every word in both languages", () => {
    const { paWhy } = at();
    for (const code of ["E_RECIPIENT_NOT_ALLOWED", "E_RECIPIENT_PLAN_RESTRICTED"]) expect(paWhy(code)).toBe(ASK_WORDS.en.e_plan);
    expect(paWhy("E_SENDER_DOMAIN_NOT_AVAILABLE")).toBe(ASK_WORDS.en.e_domain); expect(paWhy("E_DAILY_LIMIT_EXCEEDED")).toBe(ASK_WORDS.en.e_limit); expect(paWhy("E_SOMETHING_NEW")).toBe("");
    expect(Object.keys(ASK_WORDS.nl).sort()).toEqual(Object.keys(ASK_WORDS.en).sort());
    expect(PILOT_ASKS_JS).not.toMatch(/innerHTML/);
    expect(PILOT_ASKS_URL).toBe("https://app.purseragent.com/#/platform?tab=asks");
  });
});
