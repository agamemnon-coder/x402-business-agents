// The platform owner's second way in: a one-time code by e-mail (cloud/src/adminMail.ts, 27 Dec 2026). Refusals first: what
// the code does not open, a wrong, used, late or stolen code, too many tries and mails, and a cloud with nobody to mail.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { newAdminKey } from "../cloud/src/adminKeys.js";
import { codeMail, MAIL_CODES_PER_HOUR, MAIL_CODES_STRANGERS_DAY, MAIL_CODE_TRIES, MAIL_CODE_TTL_MS, MAIL_ROUTES, MAIL_SESSION_TTL_MS } from "../cloud/src/adminMail.js";
import { ROUTES } from "../cloud/src/app.js";
import { withLimits } from "../cloud/src/mailOut.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { dlpText } from "../src/lib/dlp.js";
import { signInAssertion, testCloud, type TestCloud } from "./support/cloud.js";

const OWNER = "owner@purser.test";
let c: TestCloud, mails: { to: string; subject: string; text: string }[], took: boolean;
const clouds: TestCloud[] = [];
afterAll(() => { for (const x of clouds) x.close(); });
beforeEach(async () => {
  c = testCloud(); clouds.push(c); mails = []; took = true;
  c.env.adminMail = OWNER; c.env.adminPasskeys = "required";
  c.env.alerts = { ...c.env.alerts, email: { name: "test", send: async (m) => { mails.push(m); return { ok: took, status: took ? 200 : 503, retryable: false }; } } };
});

const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
/** A named admin with a passkey, as the owner is. */
async function admin(id = "max-2026q4"): Promise<string> {
  const k = await newAdminKey({ id, scopes: ["tenants", "read", "recovery", "try"], days: 30, now: c.clock.now });
  c.env.adminKeys = [c.env.adminKeys, k.entry].filter(Boolean).join(",");
  const p = { pk: softPasskey(), credential_id: b64u(crypto.getRandomValues(new Uint8Array(16))) }, half = (h: string) => Buffer.from(h.slice(2), "hex").toString("base64url");
  const ch = await c.req("POST", "/v1/admin/passkey/challenge", { key: k.key, body: { purpose: "register" } });
  const r = await c.req("POST", "/v1/admin/passkey", { key: k.key, body: { challenge_id: ch.json.challenge_id, credential_id: p.credential_id, x: half(p.pk.key.qx), y: half(p.pk.key.qy), assertion: signInAssertion(p, ch.json.challenge as string) } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return k.key;
}
const ask = async () => (await c.req("POST", "/v1/admin/signin/mail", { body: {} })).json as { challenge_id: string };
const enter = (challenge_id: string, code: string) => c.req("POST", "/v1/admin/signin/code", { body: { challenge_id, code } });
const codeIn = (i = -1) => /(\d{4} \d{4})/.exec(mails.at(i)!.text)![1]!;
async function mailed(): Promise<string> { const a = await ask(), r = await enter(a.challenge_id, codeIn()); expect(r.status, JSON.stringify(r.json)).toBe(200); return r.json.session as string; }
const later = (ms: number) => { c.clock.now = new Date(c.clock.now.getTime() + ms); };

describe("what a mailed code does not open", () => {
  it("every admin route but the few it is for answers 403 admin_face_needed", async () => {
    await admin();
    const s = await mailed(), other = ROUTES.filter((r) => r.need === "platform" && !MAIL_ROUTES.has(`${r.method} ${r.path}`));
    expect(other.length).toBeGreaterThan(40);
    for (const r of other) {
      const a = await c.req(r.method, r.path.replace(/\{[a-z]+\}/g, "t_someone00"), { key: s, ...(r.method === "GET" ? {} : { body: {} }) });
      expect([a.status, a.json.code], `${r.method} ${r.path}`).toEqual([403, "admin_face_needed"]);
    }
  });
  it("no real pilot company and no live company: a test company only", async () => {
    await admin();
    const s = await mailed(), make = (x: object) => c.req("POST", "/v1/admin/tenants", { key: s, body: { slug: "bakery", name: "Bakery", owner: { display_name: "Owner" }, ...x } });
    for (const x of [{}, { sandbox: false }, { pilot: true }, { sandbox: true, pilot: true }, { sandbox: true, kyb: {} }]) expect((await make(x)).status, JSON.stringify(x)).not.toBe(201);
    expect((await make({ sandbox: true, pilot: true })).json.code).toBe("admin_face_needed");
    expect((await make({ sandbox: true })).status).toBe(201);
  });
  it("it is no sign-in for a company, and no passkey's session", async () => {
    await admin();
    const s = await mailed();
    expect((await c.req("GET", "/v1/me", { key: s })).status).toBe(401);
    expect((await c.req("GET", "/v1/admin/companies", { key: s.replace(/^pam\./, "pas.") })).status).toBe(401);
  });
});

describe("a code that does not work", () => {
  it("wrong, used, too old, or typed in another browser than the one that asked", async () => {
    await admin();
    const a = await ask(), code = codeIn(), b = await ask(), wrong = code.startsWith("0000") ? "11111111" : "00000000";
    expect(await enter(a.challenge_id, wrong)).toMatchObject({ status: 401, json: { code: "admin_code" } });
    expect((await enter(b.challenge_id, code)).status).toBe(code === codeIn() ? 200 : 401);
    expect((await enter(a.challenge_id, code)).status).toBe(200);
    expect((await enter(a.challenge_id, code)).status).toBe(401);
    const d = await ask(), late = codeIn(); later(MAIL_CODE_TTL_MS + 1000);
    expect((await enter(d.challenge_id, late)).status).toBe(401);
  });
  it("after five wrong tries the right one is refused too", async () => {
    await admin();
    const a = await ask(), code = codeIn();
    for (let i = 0; i < MAIL_CODE_TRIES; i++) await enter(a.challenge_id, String((Number(code.replace(" ", "")) + i + 1) % 100_000_000).padStart(8, "0"));
    expect((await enter(a.challenge_id, code)).status).toBe(401);
  });
  it("is over when the admin's key goes, and an hour after it was used", async () => {
    await admin();
    const s = await mailed();
    expect((await c.req("GET", "/v1/admin/companies", { key: s })).status).toBe(200);
    const keys = c.env.adminKeys; c.env.adminKeys = "";
    expect((await c.req("GET", "/v1/admin/companies", { key: s })).status).toBe(401);
    c.env.adminKeys = keys; later(MAIL_SESSION_TTL_MS + 1000);
    expect((await c.req("GET", "/v1/admin/companies", { key: s })).status).toBe(401);
  });
});

describe("the mail", () => {
  it("goes to the configured address only, a few an hour, and the page's answer never tells", async () => {
    const shape = (r: { status: number; json: Record<string, unknown> }) => [r.status, Object.keys(r.json).sort()];
    const nobody = await c.req("POST", "/v1/admin/signin/mail", { body: {} });
    expect(mails).toHaveLength(0); // no admin with a passkey yet
    await admin();
    const sent = await c.req("POST", "/v1/admin/signin/mail", { body: {} });
    expect(shape(sent)).toEqual(shape(nobody));
    expect((await c.req("POST", "/v1/admin/signin/mail", { body: { to: "thief@example.com" } })).status).toBe(400);
    for (let i = 0; i < 6; i++) await ask();
    expect(mails.length).toBeLessThanOrEqual(MAIL_CODES_PER_HOUR);
    expect(new Set(mails.map((m) => m.to))).toEqual(new Set([OWNER]));
    // A stranger who presses the button uses up their own few: from another address the owner's code still goes out.
    const from = (ip: string) => c.req("POST", "/v1/admin/signin/mail", { body: {}, headers: { "cf-connecting-ip": ip } });
    for (let i = 0; i < 9; i++) await from("203.0.113.7");
    const before = mails.length; await from("203.0.113.7"); expect(mails.length, "its share is used").toBe(before);
    await from("198.51.100.9"); expect(mails.length, "another address").toBe(before + 1);
    // One IPv6 line holds a whole /64 of addresses: that is one share too, or a stranger empties the hour for everybody.
    later(3_700_000); const fresh = mails.length;
    for (let i = 1; i < 30; i++) await from(`2001:db8:1:2::${i.toString(16)}`);
    expect(mails.length - fresh, "one /64").toBeLessThanOrEqual(4); const mine = mails.length;
    await from("198.51.100.9"); expect(mails.length, "the owner's still goes out").toBe(mine + 1);
    // Many networks together empty the shared hour; a network an admin logged in from before still gets its own.
    later(3_700_000); const first = (await from("192.0.2.50")).json.challenge_id as string; expect((await c.req("POST", "/v1/admin/signin/code", { body: { challenge_id: first, code: codeIn() }, headers: { "cf-connecting-ip": "192.0.2.50" } })).status).toBe(200);
    later(3_700_000); for (let i = 1; i < 40; i++) await from(`203.0.113.${i}`);
    const full = mails.length; await from("198.51.100.77"); expect(mails.length, "the shared hour is used up").toBe(full);
    await from("192.0.2.50"); expect(mails.length, "known from an earlier login").toBe(full + 1);
    for (let i = 0; i < 9; i++) await from("192.0.2.50"); expect(mails.length - full, "and it has its own limit too").toBeLessThanOrEqual(4);
    expect(JSON.stringify(await c.env.sql.all("SELECT * FROM platform_admin_networks"))).not.toContain("192.0.2");
    delete c.env.adminMail; later(3_600_000); const n = mails.length;
    expect(shape(await c.req("POST", "/v1/admin/signin/mail", { body: {} }))).toEqual(shape(nobody));
    expect(mails).toHaveLength(n);
  });
  it("strangers on many networks, all day long, never leave the owner without a code at a network they logged in from, nor fill the mailbox", async () => {
    // With the real limits on mails in front of the sender, as a deployment has them.
    c.env.alerts = { ...c.env.alerts, email: withLimits({ name: "test", send: async (m) => { mails.push(m); return { ok: true, status: 200, retryable: false }; } }, c.env.sql, { marks: true, clock: () => c.clock.now, pauseMs: 0 }) };
    c.clock.now = new Date("2026-12-28T23:50:00Z"); await admin(); const from = (ip: string) => c.req("POST", "/v1/admin/signin/mail", { body: {}, headers: { "cf-connecting-ip": ip } }), home = "192.0.2.50";
    const id = (await from(home)).json.challenge_id as string; expect((await c.req("POST", "/v1/admin/signin/code", { body: { challenge_id: id, code: codeIn() }, headers: { "cf-connecting-ip": home } })).status).toBe(200);
    later(20 * 60_000); mails = [];
    for (let h = 0; h < 23; h++) {
      for (let i = 0; i < 25; i++) await from(`2001:db8:${h}:${i}::1`);
      const n = mails.length; await from(home); expect(mails.length, `hour ${h}`).toBe(n + 1); later(3_600_000);
    }
    expect(mails.length - 23, "from strangers, in a day").toBeLessThanOrEqual(2 * MAIL_CODES_STRANGERS_DAY);
  }, 60_000);
  it("the code is stored as a keyed hash only, and passes the rule for what may leave", async () => {
    await admin(); await ask();
    const rows = JSON.stringify(await c.env.sql.all("SELECT * FROM platform_admin_challenges"));
    for (const x of [codeIn(), codeIn().replace(" ", "")]) expect(rows).not.toContain(x);
    const m = codeMail("48210937");
    expect(dlpText("message", m.text)).toContain("4821 0937"); expect(dlpText("message", m.subject)).toContain("4821 0937");
    expect(m.text).not.toMatch(/https?:/);
  });
});

it("with the code the owner sees the companies, the alarms and how far each got, with no passkey asked for", async () => {
  await admin();
  const s = await mailed();
  for (const p of ["/v1/admin/companies", "/v1/admin/progress", "/v1/admin/pilot/ends", "/v1/admin/security-log?limit=100&kind=alarm.raised", "/v1/admin/feedback"]) expect((await c.req("GET", p, { key: s })).status, p).toBe(200);
});
