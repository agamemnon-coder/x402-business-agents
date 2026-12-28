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
import { addPasskey, addPerson, ORIGIN, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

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
  // Bea has been an owner for more than a day: only then is she a second one.
  await later(25);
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

describe("a second owner who may be the first one's own", () => {
  let n = 0;
  const add = async () => (await c.req("POST", "/v1/alerts/targets", { key: t.session, headers: await upT(), body: { channel: "email", target: `ap-${++n}@example.com` } })).json.id as string;
  const confirm = async (p: { session: string; passkey: TestPerson["passkey"] }, id: string) => { const r = await c.req("POST", `/v1/alerts/pending/${id}/confirm`, { key: p.session, headers: await stepUpHeaders(c, p.session, p.passkey) }); return [r.status, r.json.code]; };
  const waits = async (id: string) => expect(((await c.req("GET", "/v1/alerts", { key: t.session })).json.pending as { id: string }[]).map((p) => p.id)).toContain(id);
  const fresh = async (p: TestPerson) => { p.session = await signIn(c, "acme", p.passkey); return p; };

  it("an owner account added since, or an hour before, confirms nothing: the target waits its day", async () => {
    const before = await addPerson(c, "acme", t.session, "owner", "Nina New");
    await later(1);
    const id = `alert.${await add()}`, after = await addPerson(c, "acme", t.session, "owner", "Finn Fresh");
    for (const p of [before, after]) expect(await confirm(await fresh(p), id)).toEqual([409, "too_new"]);
    await waits(id);
    expect(await confirm(b, id)).toEqual([200, undefined]);
  });

  it("a new passkey in an old colleague's account confirms nothing; the colleague's own one does", async () => {
    const mine = await addPasskey(c, "acme", t.session, b.id), id = `alert.${await add()}`;
    b.session = await signIn(c, "acme", b.passkey);
    expect(await confirm({ session: await signIn(c, "acme", mine), passkey: mine }, id)).toEqual([409, "too_new"]);
    await waits(id);
    expect(await confirm(await fresh(b), id)).toEqual([200, undefined]);
  });

  it("the other way round: a new account, a new passkey in an old account, or a key either made, adds it; the old owner confirms nothing", async () => {
    const addAs = async (p: { session: string; passkey: TestPerson["passkey"] }) => `alert.${(await c.req("POST", "/v1/alerts/targets", { key: p.session, headers: await stepUpHeaders(c, p.session, p.passkey), body: { channel: "email", target: `ap-${++n}@example.com` } })).json.id as string}`;
    const mine = { session: t.session, passkey: t.ownerPasskey };
    const zed = await addPerson(c, "acme", t.session, "owner", "Zed Puppet"), byZed = await addAs(zed);
    expect(await confirm(mine, byZed)).toEqual([409, "asker_new"]);
    expect(await confirm(await fresh(b), byZed)).toEqual([409, "asker_new"]);
    await waits(byZed);
    const key = await addPasskey(c, "acme", t.session, b.id), asBea = { session: await signIn(c, "acme", key), passkey: key };
    const byBea = await addAs(asBea);
    // The webhook, set with an admin key that account made.
    const made = await c.req("POST", "/v1/keys", { key: asBea.session, headers: await stepUpHeaders(c, asBea.session, key), body: { name: "hook", scopes: ["read", "admin"] } });
    expect(made.status, JSON.stringify(made.json)).toBe(201);
    expect((await c.req("POST", "/v1/webhook", { key: made.json.api_key as string, body: { url: "https://hooks.example/by-a-new-key" } })).status).toBe(200);
    expect((await c.req("DELETE", `/v1/users/${b.id}/passkeys/${key.credential_id}`, { key: t.session, headers: await upT() })).status).toBe(200);
    for (const id of [byBea, "webhook.main"]) { expect(await confirm(mine, id), id).toEqual([409, "asker_new"]); await waits(id); }
  });

  it("two accounts under one name are one person, renamed or not, and so is an owner behind a key", async () => {
    const twin = await addPerson(c, "acme", t.session, "owner", "Owner (Finance)");
    await later(25);
    let id = `alert.${await add()}`;
    expect(await confirm(await fresh(twin), id)).toEqual([409, "own_change"]);
    expect((await c.req("POST", "/v1/me/name", { key: twin.session, body: { display_name: "Tess Third" } })).status).toBe(200);
    expect(await confirm(twin, id)).toEqual([409, "too_new"]);
    await waits(id);
    await later(25);
    id = `alert.${await add()}`;
    expect((await c.req("POST", "/v1/me/name", { key: t.session, body: { display_name: "Olga Other" } })).status).toBe(200);
    expect(await confirm(b, id)).toEqual([409, "asker_renamed"]);
    await waits(id);
    await later(25);
    // The webhook may be set with an admin key: its maker is who asked.
    expect((await c.req("POST", "/v1/webhook", { key: t.key, body: { url: "https://hooks.example/by-key" } })).status).toBe(200);
    const maker = (await c.env.sql.first<{ who: string }>("SELECT k.created_by_user AS who FROM target_activations a JOIN api_keys k ON k.tenant_id = a.tenant_id AND k.id = a.created_by WHERE a.tenant_id = ? AND a.id = 'webhook.main'", [t.id]))!.who;
    expect([t.owner, null]).toContain(maker);
    expect(await confirm({ session: t.session, passkey: t.ownerPasskey }, "webhook.main")).toEqual([409, "own_change"]);
  });
});

describe("Ask again before sensitive changes", () => {
  it("switching it off needs a fresh assertion, waits a day while a second owner is there, and is told to every owner", async () => {
    expect((await c.req("POST", "/v1/security/settings", { key: t.session, body: { step_up: true } })).json.code).toBe("step_up_required");
    expect((await c.req("POST", "/v1/security/settings", { key: t.session, headers: await upT(), body: { step_up: true } })).status).toBe(200);
    expect((await c.req("POST", "/v1/security/settings", { key: t.session, headers: await upT(), body: { step_up: false } })).status).toBe(202);
    expect(ownerMails("One person made a setting less strict: it waits a day, or for a second person")).toEqual(["anna@acme.test", "bea@acme.test"]);
  });
});
