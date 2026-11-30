// Who hears about payments (security review item 1, 30 Nov). Before, only passkey and key changes were told to every
// owner; adding or removing an alert target, changing the signed webhook or a chat hook, or switching "Ask again before
// sensitive changes" off only wrote a security event, and the five minutes after sign-in counted as a fresh passkey
// check. It holds:
//   - each of those changes needs a fresh passkey ASSERTION (POST /v1/auth/step-up): the sign-in alone is not enough;
//   - each is told to every owner (an e-mail to each, besides the security event);
//   - a removed target is told it was removed, on its own channel; a webhook or chat hook that is replaced or removed
//     gets one last message saying so;
//   - a new or changed target, webhook or chat hook hears nothing for 24 hours (the deployment's setting), unless a
//     second owner confirms it with their own passkey; the owner who made the change cannot confirm it.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dispatchConfirmation, type EmailProvider } from "../cloud/src/alerts.js";
import { notify } from "../cloud/src/monitor.js";
import { postEvent } from "../cloud/src/chatHooks.js";
import { addPerson, ORIGIN, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

type Mail = { to: string; subject: string; text: string };
const EMAIL = "ap-alerts@example.com";
const SLACK = "https://hooks.slack.com/services/T0000TEST/B0000TEST/abcdefghijklmnop";
let c: TestCloud, t: TestTenant, b: TestPerson;
const mails: Mail[] = [];
const posts: { url: string; body: string }[] = [];
const email: EmailProvider = { name: "test", send: async (m) => { mails.push(m); return { ok: true, status: 200, retryable: false }; } };
const ownerMails = (words: string) => mails.filter((m) => m.subject === `[Purser] ${words}`).map((m) => m.to).sort();
const upT = () => stepUpHeaders(c, t.session, t.ownerPasskey);
const upB = () => stepUpHeaders(c, b.session, b.passkey);
const later = async (hours: number) => {
  c.clock.now = new Date(c.clock.now.getTime() + hours * 3_600_000);
  t.session = await signIn(c, "acme", t.ownerPasskey);
  b.session = await signIn(c, "acme", b.passkey);
};
const confirmTo = () => dispatchConfirmation({ sql: c.env.sql, tenantId: t.id, now: c.clock.now, out: c.env.outbound, providers: c.env.alerts, retryDelayMs: 0, origin: ORIGIN },
  { proposal_id: `P-${c.clock.now.getTime()}`, terms_sha256: "0".repeat(64), approved_at: c.clock.now.toISOString(), subject: "You approved", text: "It runs now." });

beforeAll(async () => {
  c = testCloud();
  // The deployed Worker's setting (ALERT_TARGET_DELAY_HOURS unset: 24).
  c.env.targetActivationHours = 24;
  t = await c.tenant("acme");
  b = await addPerson(c, "acme", t.session, "owner", "Bea Owner");
  for (const [id, address] of [[t.owner, "anna@acme.test"], [b.id, "bea@acme.test"]] as const) await c.env.sql.run("UPDATE users SET email = ? WHERE tenant_id = ? AND id = ?", [address, t.id, id]);
  c.env.outbound = async (url, init) => { posts.push({ url, body: String(init.body) }); return new Response("{}", { status: 200 }); };
  c.env.retryDelayMs = 0;
  c.env.alerts = { email, testMoney: true };
});
afterAll(() => c.close());

describe("an alert target", () => {
  let id: string;
  it("needs a fresh passkey assertion: a session just signed in is not enough", async () => {
    const plain = await c.req("POST", "/v1/alerts/targets", { key: t.session, body: { channel: "email", target: EMAIL } });
    expect(plain.status).toBe(403);
    expect(plain.json.code).toBe("step_up_required");
    const r = await c.req("POST", "/v1/alerts/targets", { key: t.session, headers: await upT(), body: { channel: "email", target: EMAIL } });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    id = r.json.id as string;
    expect(r.json.active_from).toBe(new Date(c.clock.now.getTime() + 24 * 3_600_000).toISOString());
  });

  it("is told to every owner, and hears nothing for 24 hours", async () => {
    expect(ownerMails("An approval alert target was added")).toEqual(["anna@acme.test", "bea@acme.test"]);
    const shown = (await c.req("GET", "/v1/alerts", { key: t.session })).json as { targets: { id: string; pending: boolean; active_from: string | null }[]; pending: { id: string }[] };
    expect(shown.targets.find((x) => x.id === id)).toMatchObject({ pending: true });
    expect(shown.pending.map((p) => p.id)).toEqual([`alert.${id}`]);
    expect(await confirmTo()).toEqual([]);
  });

  it("the owner who added it cannot confirm it; a second owner can, with their own passkey, and it hears at once", async () => {
    expect((await c.req("POST", `/v1/alerts/pending/alert.${id}/confirm`, { key: t.session, headers: await upT() })).status).toBe(409);
    expect((await c.req("POST", `/v1/alerts/pending/alert.${id}/confirm`, { key: b.session })).json.code).toBe("step_up_required");
    const ok = await c.req("POST", `/v1/alerts/pending/alert.${id}/confirm`, { key: b.session, headers: await upB() });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(ownerMails("A new alert target was confirmed by a second owner")).toEqual(["anna@acme.test", "bea@acme.test"]);
    expect((await confirmTo()).map((d) => d.status)).toEqual(["sent"]);
  });

  it("removed: the removed target is told on its own channel, and so is every owner", async () => {
    const before = mails.length;
    expect((await c.req("DELETE", `/v1/alerts/targets/${id}`, { key: t.session })).json.code).toBe("step_up_required");
    expect((await c.req("DELETE", `/v1/alerts/targets/${id}`, { key: t.session, headers: await upT() })).status).toBe(200);
    const farewell = mails.slice(before).find((m) => m.to === EMAIL)!;
    expect(farewell.subject).toMatch(/removed/i);
    expect(farewell.text).not.toMatch(/https?:\/\//);
    expect(ownerMails("An approval alert target was removed")).toEqual(["anna@acme.test", "bea@acme.test"]);
  });
});

describe("the signed webhook and the chat hooks", () => {
  it("a new webhook is told to every owner and hears nothing for 24 hours; replaced, the old one is told", async () => {
    expect((await c.req("POST", "/v1/webhook", { key: t.session, body: { url: "https://hooks.example/one" } })).json.code).toBe("step_up_required");
    const set = await c.req("POST", "/v1/webhook", { key: t.session, headers: await upT(), body: { url: "https://hooks.example/one" } });
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    expect(ownerMails("The company's signed webhook was set or changed")).toEqual(["anna@acme.test", "bea@acme.test"]);
    expect(await notify(c.env.sql, t.id, "security.test", { id: "1" }, c.clock.now, c.env.outbound, 0)).toBe(false);
    await later(25);
    expect(await notify(c.env.sql, t.id, "security.test", { id: "2" }, c.clock.now, c.env.outbound, 0)).toBe(true);
    posts.length = 0;
    expect((await c.req("POST", "/v1/webhook", { key: t.session, headers: await upT(), body: { url: "https://hooks.example/two" } })).status).toBe(200);
    expect(posts.some((p) => p.url === "https://hooks.example/one" && JSON.parse(p.body).type === "webhook.replaced")).toBe(true);
    // The new one waits its 24 hours too.
    expect(await notify(c.env.sql, t.id, "security.test", { id: "3" }, c.clock.now, c.env.outbound, 0)).toBe(false);
  });

  it("a chat hook: needs the assertion, waits 24 hours, and its URL is told when it is removed", async () => {
    expect((await c.req("POST", "/v1/chat-hooks/slack", { key: t.session, body: { url: SLACK } })).json.code).toBe("step_up_required");
    expect((await c.req("POST", "/v1/chat-hooks/slack", { key: t.session, headers: await upT(), body: { url: SLACK } })).status).toBe(200);
    expect(ownerMails("A Slack or Teams webhook was set or changed")).toEqual(["anna@acme.test", "bea@acme.test"]);
    const chat = () => ({ sql: c.env.sql, tenantId: t.id, now: c.clock.now, out: c.env.outbound, retryDelayMs: 0, origin: ORIGIN });
    expect(await postEvent(chat(), { type: "payment.paid", data: { invoice_id: "AP-1" } })).toEqual([]);
    await later(25);
    expect(await postEvent(chat(), { type: "payment.paid", data: { invoice_id: "AP-1" } })).toEqual([{ product: "slack", status: 200 }]);
    posts.length = 0;
    expect((await c.req("DELETE", "/v1/chat-hooks/slack", { key: t.session, headers: await upT() })).status).toBe(200);
    expect(posts.some((p) => p.url === SLACK && /removed/i.test(p.body))).toBe(true);
    expect(ownerMails("A Slack or Teams webhook was removed")).toEqual(["anna@acme.test", "bea@acme.test"]);
  });
});

describe("Ask again before sensitive changes", () => {
  it("switching it off needs a fresh assertion and is told to every owner", async () => {
    expect((await c.req("POST", "/v1/security/settings", { key: t.session, body: { step_up: true } })).json.code).toBe("step_up_required");
    expect((await c.req("POST", "/v1/security/settings", { key: t.session, headers: await upT(), body: { step_up: true } })).status).toBe(200);
    expect((await c.req("POST", "/v1/security/settings", { key: t.session, headers: await upT(), body: { step_up: false } })).status).toBe(200);
    expect(ownerMails("Ask again before sensitive changes was switched off")).toEqual(["anna@acme.test", "bea@acme.test"]);
  });
});
