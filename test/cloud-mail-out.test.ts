// Purser Cloud's e-mail through Cloudflare's Email Sending (26 Dec 2026; cloud/src/mailOut.ts): the binding ALERT_EMAIL,
// no key. What goes out and what cannot be built from it, what each of Cloudflare's codes means, that nothing of a
// refusal's words is logged, that a notice is not sent twice when the answer was lost, and the day's limits. Then every
// rule that waits for the CFO or an owner to be told, with a sender that works, one that refuses and one that hangs.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { liveProblems } from "../scripts/deploy.js";
import { cfoStopChallengeOf } from "../src/lib/challengeDomain.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { tellAnnounced } from "../cloud/src/announcedTold.js";
import { addTarget, dispatchApprovalAlert, resendEmail, type EmailProvider } from "../cloud/src/alerts.js";
import { bump } from "../cloud/src/auth.js";
import { breachNotice } from "../cloud/src/incidents.js";
import { landLeaves } from "../cloud/src/eraseNow.js";
import { cloudflareEmail, mailOf, MAILS_ALWAYS, MAILS_OF_ONE_KIND, MAILS_OF_ONE_WAIT, MAILS_PER_DAY, withLimits } from "../cloud/src/mailOut.js";
import { tellEveryOwner } from "../cloud/src/ownerNotice.js";
import { copyList } from "../cloud/src/copiesElsewhere.js";
import { servicesTouching, useMailSetting } from "../cloud/src/pilotAgreement.js";
import { mailReady, runMonthlyDigests } from "../cloud/src/monthlyDigest.js";
import { purgeExpired } from "../cloud/src/privacy.js";
import { whoGets } from "../cloud/src/whoGets.js";
import type { SendEmailBinding } from "../worker/src/pilotMail.js";
import type { Announcement } from "../src/lib/announced.js";
import { addPerson, cloudAssertion, ORIGIN, RP, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";
import { cloudWranglerConfig } from "./support/wranglerConfig.js";

vi.setConfig({ testTimeout: 60_000 });
type Out = Parameters<SendEmailBinding["send"]>[0];
const FROM = "notices@purseragent.com", IBAN = "NL91ABNA0417164300", TENANT = "t_mailtest01", HOUR = 3_600_000;
const mail = (o: Partial<Parameters<EmailProvider["send"]>[0]> = {}) => ({ to: "cfo@example.com", subject: "[Purser] A passkey was added", text: "Words.\nThis notice approves nothing and carries no link.", idempotencyKey: "k1", tenant: TENANT, ...o });
const refuses = (code: string) => Object.assign(new Error("550 no such user cfo@example.com at mx.example.com"), { code });
/** A binding that takes every mail, or does what `how` does. */
function binding(how?: (m: Out, n: number) => Promise<{ messageId?: string }>) {
  const sent: Out[] = [];
  return { sent, b: { send: async (m: Out) => { sent.push(m); return how ? how(m, sent.length) : { messageId: "<0101abc-DEF@purseragent.com>" }; } } as SendEmailBinding };
}
const hang = () => new Promise<never>(() => undefined);
let lines: string[] = [];
beforeEach(() => { lines = []; for (const k of ["log", "warn", "error", "info"] as const) vi.spyOn(console, k).mockImplementation((...a: unknown[]) => { lines.push(a.map(String).join(" ")); }); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe("one mail through Cloudflare", () => {
  it("goes out from one sender, in text (and as a page when there is one), and its id holds no address", async () => {
    const { sent, b } = binding();
    expect(await cloudflareEmail({ binding: b, from: FROM }).send(mail())).toEqual({ ok: true, status: 200, retryable: false, providerRef: "0101abc-DEF" });
    expect(sent).toEqual([{ to: "cfo@example.com", from: { email: FROM, name: "Purser" }, subject: "[Purser] A passkey was added", text: "Words.\nThis notice approves nothing and carries no link." }]);
    await cloudflareEmail({ binding: b, from: FROM }).send(mail({ html: "<p>Hello</p>", replyTo: "privacy@purseragent.com" }));
    expect(sent[1]).toMatchObject({ html: "<p>Hello</p>", replyTo: "privacy@purseragent.com" });
  });

  it("passes the same rule as Resend's: an account in the subject, the text or the page leaves as its last four", async () => {
    const { sent, b } = binding(), bodies: Record<string, unknown>[] = [];
    const m = mail({ subject: `Pay ${IBAN}`, text: `To ${IBAN}`, html: `<p>${IBAN}</p>` });
    await cloudflareEmail({ binding: b, from: FROM }).send(m);
    await resendEmail({ apiKey: "k", from: FROM }, async (_u, i) => { bodies.push(JSON.parse(String(i.body)) as Record<string, unknown>); return new Response("{}", { status: 200 }); }).send(m);
    expect(JSON.stringify(sent[0])).not.toContain(IBAN);
    expect([sent[0]!.subject, sent[0]!.text, sent[0]!.html]).toEqual([bodies[0]!.subject, bodies[0]!.text, bodies[0]!.html]);
    // Cut only after the rule: half an account at the end of a long subject never passes.
    await cloudflareEmail({ binding: b, from: FROM }).send(mail({ subject: `${"x".repeat(185)} ${IBAN}` }));
    expect(sent[1]!.subject).not.toContain("NL91ABNA0417");
    expect([...sent[1]!.subject].length).toBeLessThanOrEqual(200);
  });

  it("a subject cannot become a header, and an address that is not one plain address is never handed over", async () => {
    const { sent, b } = binding(), p = cloudflareEmail({ binding: b, from: FROM });
    await p.send(mail({ subject: "A key\r\nBcc: all@x.example\u2028X-Y: 1\u0000" }));
    expect(sent[0]!.subject).toBe("A key Bcc: all@x.example X-Y: 1");
    for (const to of ["a@x.example\r\nBcc: b@x.example", "a@x.example, b@x.example", "Name <a@x.example>", "\"a b\"@x.example", "a@x.example;b@x.example", "a@localhost", "", " a@x.example"]) expect(await p.send(mail({ to })), to).toEqual({ ok: false, status: 400, retryable: false });
    expect(sent).toHaveLength(1);
    for (const to of ["o'brien+ap@sub.example.co.uk", "jan@xn--bcher-kva.example"]) expect((await p.send(mail({ to }))).ok, to).toBe(true);
  });

  it("each of Cloudflare's codes is retryable or final, and only the code is logged", async () => {
    const send = (e: unknown) => cloudflareEmail({ binding: binding(async () => { throw e; }).b, from: FROM }).send(mail());
    for (const [code, status] of [["E_RATE_LIMIT_EXCEEDED", 429], ["E_INTERNAL_SERVER_ERROR", 503]] as const) expect(await send(refuses(code)), code).toEqual({ ok: false, status, retryable: true });
    for (const [code, status] of [["E_DAILY_LIMIT_EXCEEDED", 429], ["E_EMAIL_SENDING_NOT_READY", 503], ["E_ACCOUNT_SUSPENDED", 403], ["E_RECIPIENT_SUPPRESSED", 400], ["E_RECIPIENT_NOT_ALLOWED", 400], ["E_RECIPIENT_PLAN_RESTRICTED", 400],
      ["E_SENDER_NOT_VERIFIED", 400], ["E_SENDER_DOMAIN_NOT_AVAILABLE", 400], ["E_DELIVERY_FAILED", 400], ["E_VALIDATION_ERROR", 400], ["E_SOMETHING_NEW", 400]] as const) expect(await send(refuses(code)), code).toEqual({ ok: false, status, retryable: false });
    expect(await send(new TypeError("no `to` for cfo@example.com"))).toEqual({ ok: false, status: 400, retryable: false });
    // No code, or one that is no code of Cloudflare's: nobody knows whether it went.
    for (const e of [new Error("Network connection lost to cfo@example.com"), refuses("cfo@example.com"), "text", null]) expect(await send(e)).toEqual({ ok: false, status: 0, retryable: false, lost: true });
    expect(lines.join("\n")).toContain("E_RECIPIENT_SUPPRESSED");
    expect(lines.join("\n")).not.toMatch(/example\.com|no such user|550|connection lost/);
  });

  it("one that hangs is given up on, as an answer that was lost", async () => {
    expect(await cloudflareEmail({ binding: binding(hang).b, from: FROM }, 10).send(mail())).toEqual({ ok: false, status: 0, retryable: false, lost: true });
  });
});

describe("a service that hangs holds nothing up for long", () => {
  it("after two mails in a row without an answer the next are refused at once, as not sent, until a minute has passed", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-27T10:00:00Z") });
    let how: "hangs" | "works" = "hangs";
    const { sent, b } = binding(() => (how === "hangs" ? hang() : Promise.resolve({ messageId: "x" }))), p = cloudflareEmail({ binding: b, from: FROM }, 10);
    for (let i = 0; i < 2; i++) expect(await p.send(mail())).toMatchObject({ ok: false, lost: true });
    // Not handed over, so not lost: it may be asked for again.
    for (let i = 0; i < 5; i++) expect(await p.send(mail())).toEqual({ ok: false, status: 503, retryable: false });
    expect(sent).toHaveLength(2);
    vi.setSystemTime(Date.now() + 61_000);
    how = "works";
    expect((await p.send(mail())).ok).toBe(true);
    // One that hung before it no longer counts.
    how = "hangs";
    expect(await p.send(mail())).toMatchObject({ lost: true });
    how = "works";
    expect((await p.send(mail())).ok).toBe(true);
  });
});

describe("not twice, and not without end", () => {
  let c: TestCloud;
  let clock: Date;
  beforeEach(async () => { c = testCloud(); await c.tenant("mail-marks", { bare: true }); clock = new Date("2026-12-27T10:00:00Z"); });
  afterEach(() => c.close());
  const through = (b: SendEmailBinding, waitMs = 10) => withLimits(cloudflareEmail({ binding: b, from: FROM }, waitMs), c.env.sql, { marks: true, clock: () => clock, pauseMs: 0 });

  it("a notice that was taken is not sent again under its key, not a month later either; another key or address is", async () => {
    const { sent, b } = binding(), p = through(b);
    expect((await p.send(mail())).ok).toBe(true);
    clock = new Date("2027-01-20T10:00:00Z");
    await purgeExpired(c.env.sql, c.env.blobs, clock);
    expect(await p.send(mail())).toEqual({ ok: true, status: 200, retryable: false });
    expect(sent).toHaveLength(1);
    await p.send(mail({ to: "owner@example.com" }));
    await p.send(mail({ idempotencyKey: "k2" }));
    expect(sent).toHaveLength(3);
    // The marks hold no address and no key.
    expect(JSON.stringify(await c.env.sql.all("SELECT bucket FROM rate_hits", []))).not.toMatch(/example|"k1/);
  });

  it("one whose answer was lost is not sent a second time that day, by nobody's retry, and once more the next day when asked", async () => {
    const { sent, b } = binding((_m, n) => (n === 1 ? hang() : Promise.resolve({ messageId: "x" }))), p = through(b);
    expect(await p.send(mail())).toMatchObject({ ok: false, status: 0, retryable: false });
    expect(await p.send(mail())).toEqual({ ok: false, status: 0, retryable: false });
    expect(sent).toHaveLength(1);
    clock = new Date("2026-12-28T10:00:00Z");
    expect((await p.send(mail())).ok).toBe(true);
    expect(sent).toHaveLength(2);
  });

  // The first mail is held at the service until the second has had its answer, so the two overlap on a slow machine too: PATIENT, so that
  // the held one is not given up as lost meanwhile.
  const PATIENT = 20_000;
  const held = (then: () => Promise<{ messageId: string }>) => { let go = (): void => undefined, came = (): void => undefined; const free = new Promise<void>((r) => { go = r; }), there = new Promise<void>((r) => { came = r; }); return { go: () => go(), there, answer: async () => { came(); await free; return then(); } }; };
  it("two at once under one key: one goes", async () => {
    const h = held(() => Promise.resolve({ messageId: "x" })), { sent, b } = binding(() => h.answer()), p = through(b, PATIENT);
    const first = p.send(mail()); await h.there;
    expect(await p.send(mail())).toEqual({ ok: false, status: 0, retryable: false });
    h.go();
    expect((await first).ok).toBe(true);
    expect(sent).toHaveLength(1);
  });

  it("two at once with nothing held: whichever comes first, one mail goes", async () => {
    const { sent, b } = binding(), p = through(b, PATIENT), r = await Promise.all([p.send(mail()), p.send(mail())]);
    // The second says no while the first is on its way, or that it was sent when the first is done already.
    expect(r.some((x) => x.ok)).toBe(true);
    expect(sent).toHaveLength(1);
  });

  it("two at once of which the one that went was refused: it is tried again the same day", async () => {
    const h = held(() => Promise.reject(refuses("E_DAILY_LIMIT_EXCEEDED"))), { sent, b } = binding((_m, n) => (n === 1 ? h.answer() : Promise.resolve({ messageId: "x" }))), p = through(b, PATIENT);
    const first = p.send(mail()); await h.there;
    expect((await p.send(mail())).ok).toBe(false);
    h.go();
    expect((await first).ok).toBe(false);
    expect((await p.send(mail())).ok).toBe(true);
    expect(sent).toHaveLength(2);
  });

  it("a refusal keeps no mark: it is tried again. A busy service gets two more tries for a notice, none for an alert, which has its own", async () => {
    const busy = binding((_m, n) => (n < 3 ? Promise.reject(refuses("E_RATE_LIMIT_EXCEEDED")) : Promise.resolve({ messageId: "x" })));
    expect((await through(busy.b).send(mail())).ok).toBe(true);
    expect(busy.sent).toHaveLength(3);
    const alert = binding(() => Promise.reject(refuses("E_RATE_LIMIT_EXCEEDED")));
    expect(await through(alert.b).send(mail({ idempotencyKey: "a1", alert: true }))).toEqual({ ok: false, status: 429, retryable: true });
    expect(alert.sent).toHaveLength(1);
    const no = binding((_m, n) => (n === 1 ? Promise.reject(refuses("E_RECIPIENT_SUPPRESSED")) : Promise.resolve({ messageId: "x" })));
    expect((await through(no.b).send(mail({ idempotencyKey: "n1" }))).ok).toBe(false);
    expect(no.sent).toHaveLength(1);
    expect((await through(no.b).send(mail({ idempotencyKey: "n1" }))).ok).toBe(true);
  });

  it("one address gets no more than its day's number from one company; another company, an alert and the next day still reach it", async () => {
    const { sent, b } = binding(), p = through(b), max = MAILS_PER_DAY.notice.address;
    for (let i = 0; i < max; i++) expect((await p.send(mail({ idempotencyKey: `n${i}` }))).ok).toBe(true);
    // Another spelling is the same address.
    expect(await p.send(mail({ idempotencyKey: "over", to: "CFO@Example.com" }))).toEqual({ ok: false, status: 429, retryable: false, capped: true });
    expect(sent).toHaveLength(max);
    expect(lines.join("\n")).toMatch(/email_limit/);
    expect(lines.join("\n")).not.toMatch(/cfo@/i);
    expect((await p.send(mail({ idempotencyKey: "over", tenant: "t_mailtest02" }))).ok).toBe(true);
    expect((await p.send(mail({ idempotencyKey: "alert", alert: true }))).ok).toBe(true);
    clock = new Date("2026-12-28T00:00:01Z");
    expect((await p.send(mail({ idempotencyKey: "over" }))).ok).toBe(true);
  });

  it("one kind of notice never uses up the others': its last mail says so, and another kind, or another rule, still arrives (28 Dec 2026)", async () => {
    const { sent, b } = binding(), p = through(b);
    for (const waits of [undefined, true] as const) {
      sent.length = 0; const most = waits ? MAILS_OF_ONE_WAIT : MAILS_OF_ONE_KIND;
      const one = (i: number, about: string) => p.send(mail({ idempotencyKey: `${String(waits)}-${about}-${i}`, about, ...(waits ? { waits } : {}) }));
      for (let i = 0; i < most + 5; i++) expect((await one(i, "security.loosening_waits:small")).ok, String(i)).toBe(i < most);
      expect(sent.map((m) => /last mail of this kind today/.test(m.text))).toEqual(Array.from({ length: most }, (_, i) => i === most - 1));
      expect((await one(0, "security.loosening_waits:step_up")).ok).toBe(true);
      expect((await one(0, "passkey.added:")).ok).toBe(true);
    }
  });

  it("a company, one address over all companies, and Purser as a whole have a number too; what was refused counts for nothing", async () => {
    const day = Date.parse("2026-12-27T00:00:00Z") / 1000, { sent, b } = binding(), p = through(b);
    const full = async (bucket: string, n: number, m: ReturnType<typeof mail>) => { await bump(c.env.sql, bucket, day, n); const r = await p.send(m); await bump(c.env.sql, bucket, day, -n); return r.capped; };
    expect(await full(`mail-notice:${TENANT}`, MAILS_PER_DAY.notice.company, mail())).toBe(true);
    // Past what all of them may have, a company's first few of a day still go (28 Dec 2026), up to three times that number.
    expect(await full("mail-notice", MAILS_PER_DAY.notice.all * 3, mail())).toBe(true);
    await bump(c.env.sql, `mail-notice:${TENANT}`, day, MAILS_ALWAYS);
    expect(await full("mail-notice", MAILS_PER_DAY.notice.all, mail())).toBe(true);
    await bump(c.env.sql, `mail-notice:${TENANT}`, day, -MAILS_ALWAYS);
    expect(await full("mail-alert", MAILS_PER_DAY.alert.all, mail({ alert: true }))).toBe(true);
    const seen = (await c.env.sql.all<{ bucket: string }>("SELECT bucket FROM rate_hits WHERE bucket LIKE 'mail-alert-to:%'", []))[0]!.bucket;
    expect(await full(seen, MAILS_PER_DAY.alert.everywhere, mail({ alert: true, tenant: "t_mailtest03" }))).toBe(true);
    expect(sent).toEqual([]);
    expect(await c.env.sql.all("SELECT bucket FROM rate_hits WHERE bucket LIKE 'mail-%' AND count <> 0", [])).toEqual([]);
    expect((await p.send(mail())).ok).toBe(true);
  });
});

describe("what a deployment mails with", () => {
  const db = { prepare: () => { throw new Error("not asked"); }, batch: async () => [], exec: async () => ({}) } as never, out = async () => new Response("{}");
  const b = binding().b;
  it("Resend with its two settings goes first; else the binding with its sender; a half of either is nothing", () => {
    const name = (e: Record<string, unknown>) => mailOf({ DB: db, ...e }, out)?.name;
    expect(name({ RESEND_API_KEY: "re_1", ALERT_EMAIL_FROM: "a@b.example", ALERT_EMAIL: b, ALERT_EMAIL_SENDER: FROM })).toBe("resend");
    expect(name({ ALERT_EMAIL: b, ALERT_EMAIL_SENDER: FROM })).toBe("cloudflare");
    expect(name({ RESEND_API_KEY: "re_1", ALERT_EMAIL: b, ALERT_EMAIL_SENDER: FROM })).toBe("cloudflare");
    for (const e of [{}, { ALERT_EMAIL: b }, { ALERT_EMAIL_SENDER: FROM }, { ALERT_EMAIL: {}, ALERT_EMAIL_SENDER: FROM }, { ALERT_EMAIL: b, ALERT_EMAIL_SENDER: "Purser <a@b.example>" }]) expect(name(e)).toBeUndefined();
  });

  it("the product's config binds it with the one sender it may use, and no key; the try site has none", () => {
    const cfg = cloudWranglerConfig() as unknown as { send_email: unknown; vars: Record<string, string> };
    expect(cfg.vars.ALERT_EMAIL_SENDER).toBe(FROM);
    expect(cfg.send_email).toEqual([{ name: "ALERT_EMAIL", allowed_sender_addresses: [FROM] }]);
    expect(readFileSync("cloud/wrangler.try.jsonc", "utf8")).not.toMatch(/send_email|ALERT_EMAIL/);
  });

  it("a deploy of Purser Cloud whose health says it cannot mail is a wrong one", () => {
    const at = (ok: boolean, name: "purser-cloud" | "purser-try") => liveProblems({ status: 200, headers: new Headers(), body: { build: { sha: "0123456789ab" }, mail: { ok } } }, "0123456789ab".padEnd(40, "0"), name).filter((x) => /e-mail/.test(x));
    expect(at(true, "purser-cloud")).toEqual([]);
    expect(at(false, "purser-try")).toEqual([]);
    expect(at(false, "purser-cloud")).toEqual([expect.stringMatching(/ALERT_EMAIL/)]);
  });
});

describe("the rules that wait for somebody to be told, with a sender that works, refuses or hangs", () => {
  const SLUG = "mail-walk";
  let c: TestCloud, A: TestTenant, cfo: TestPerson;
  let how: "works" | "refuses" | "hangs" = "works";
  let box: ReturnType<typeof binding>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-08T12:00:00Z") });
    how = "works";
    box = binding((m) => (how === "works" || !m.to.startsWith("cleo") ? Promise.resolve({ messageId: "x" }) : how === "refuses" ? Promise.reject(refuses("E_RECIPIENT_SUPPRESSED")) : hang()));
    c = testCloud({ engine: true, secureDefaults: true });
    c.env.outbound = async () => new Response("ok", { status: 200 });
    c.env.retryDelayMs = 0;
    c.env.alerts = { email: withLimits(cloudflareEmail({ binding: box.b, from: FROM }, 10), c.env.sql, { marks: true, pauseMs: 0 }), testMoney: true };
    A = await c.tenant(SLUG);
    cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    for (const [id, e] of [[cfo.id, "cleo@example.com"], [A.owner, "anna@example.com"]] as const) await c.env.sql.run("UPDATE users SET email = ? WHERE id = ?", [e, id]);
    box.sent.length = 0;
  }, 60_000);
  afterEach(() => c.close());
  const as = async (w: { session: string; passkey: TestTenant["ownerPasskey"] }, method: string, path: string, body?: unknown) => c.req(method, path, { key: w.session, headers: await stepUpHeaders(c, w.session, w.passkey), ...(body === undefined ? {} : { body }) });
  const owner = () => ({ session: A.session, passkey: A.ownerPasskey });
  const waits = async () => (await c.req("GET", "/v1/waiting", { key: A.session })).json.items as unknown[];
  const later = async (ms: number) => { vi.setSystemTime(Date.now() + ms); c.clock.now = new Date(c.clock.now.getTime() + ms); await landLeaves(c.env, c.clock.now); A.session = await signIn(c, SLUG, A.ownerPasskey); };
  const toCleo = () => box.sent.filter((m) => m.to === "cleo@example.com");
  const newKey = async (w: TestPerson) => {
    const phone = new FakeAuthenticator("platform"), s = await as(w, "POST", "/v1/engine/passkey/start");
    return as(w, "POST", "/v1/engine/passkey/finish", { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) });
  };

  it("works: the health says mail is on, the CFO's removal waits 72 hours after they were told, and their own passkey stops it", async () => {
    expect((await c.req("GET", "/v1/health", {})).json.mail).toEqual({ ok: true });
    const r = await as(owner(), "POST", `/v1/users/${cfo.id}/erase`);
    expect([r.status, r.json.cfo_told], JSON.stringify(r.json)).toEqual([202, "sent"]);
    expect(toCleo()).toHaveLength(1);
    expect(toCleo()[0]!.text).toMatch(/\/cfo-stop[^]*carries no link/);
    expect(toCleo()[0]!.text).not.toMatch(/https?:/);
    expect(toCleo()[0]).not.toHaveProperty("html");
    expect(toCleo()[0]).not.toHaveProperty("replyTo");
    const ch = (await c.req("POST", "/v1/auth/cfo-stop/challenge", { body: {} })).json;
    expect((await c.req("POST", "/v1/auth/cfo-stop", { body: { challenge_id: ch.challenge_id, credential_id: cfo.passkey.credential_id, assertion: cloudAssertion(cfo.passkey, await cfoStopChallengeOf(String(ch.challenge))) } })).json).toEqual({ removal: true, keys: 0 });
    expect(await waits()).toEqual([]);
  });

  it("works, and nobody stops it: the removal happens after 72 hours, and the last mail goes to the address they had", async () => {
    expect((await as(owner(), "POST", `/v1/users/${cfo.id}/erase`)).status).toBe(202);
    await later(73 * HOUR);
    expect((await c.env.sql.first<{ e: string | null }>("SELECT erased_at AS e FROM users WHERE id = ?", [cfo.id]))!.e).not.toBeNull();
    expect(toCleo().map((m) => m.subject)).toEqual(["[Purser] An owner asked to remove you as CFO", "[Purser] You were removed as CFO"]);
  });

  it.each(["refuses", "hangs"] as const)("%s: a CFO who has an address and was not told keeps their place, and nobody else's approval key waits its time unheard", async (what) => {
    how = what;
    const r = await as(owner(), "POST", `/v1/users/${cfo.id}/erase`);
    expect([r.status, r.json.code], JSON.stringify(r.json)).toEqual([503, "cfo_not_told"]);
    expect(await waits()).toEqual([]);
    // One try each, also of the one that hangs: it may have gone.
    expect(toCleo()).toHaveLength(1);
    const other = await addPerson(c, SLUG, A.session, "cfo", "Other CFO"), key = await newKey(other);
    expect([key.status, key.json.code], JSON.stringify(key.json)).toEqual([503, "cfo_not_told"]);
    expect((await c.env.engine!(A.id).status()).passkeys).toEqual([]);
    await later(73 * HOUR);
    expect((await c.env.sql.first<{ e: string | null }>("SELECT erased_at AS e FROM users WHERE id = ?", [cfo.id]))!.e).toBeNull();
    // The company's own log says of nobody that a mail reached them.
    expect(lines.join("\n")).not.toMatch(/cleo@/);
    // The mail works again: asked once more, it waits, told.
    how = "works";
    expect((await as(owner(), "POST", `/v1/users/${cfo.id}/erase`)).json.cfo_told).toBe("sent");
  });

  it("a flood of other notices does not silence the one about a change that starts by itself, nor the CFO's own", async () => {
    const day = Math.floor(Date.now() / 86_400_000) * 86_400;
    await bump(c.env.sql, `mail-notice:${A.id}`, day, MAILS_PER_DAY.notice.company);
    const tell = (kind: string) => tellEveryOwner(c.env, A.id, { kind, actor: A.owner, hook: "security.test", detail: {} }, c.clock.now);
    expect((await tell("security.step_up_on")).emails.map((e) => e.status)).toEqual(["failed"]);
    for (const kind of ["security.loosening_waits", "policy.waits", "approval_key.added", "approval_key.pq_recovery_requested", "guard.lift_wait", "recovery.requested", "incident.breach_notice"]) expect((await tell(kind)).emails.every((e) => e.status === "sent"), kind).toBe(true);
    // Many of one thing leave the mail of another alone: another rule, another act, another change, and an alarm that is critical.
    const about = async (kind: string, detail: Record<string, string>) => (await tellEveryOwner(c.env, A.id, { kind, actor: A.owner, hook: "security.test", detail }, c.clock.now)).emails.map((e) => e.status);
    await bump(c.env.sql, `mail-notice:${A.id}`, day, -MAILS_PER_DAY.notice.company);
    for (const [kind, much, other] of [["policy.waits", { proposal: "pp_1" }, { proposal: "pp_2" }], ["platform.act_waits", { what: "one" }, { what: "two" }], ["security.loosening_waits", { setting: "ip_allowlist" }, { setting: "step_up" }], ["guard.alert", { finding: "new_payee", severity: "high" }, { finding: "odd_hour", severity: "high" }]] as const) {
      await c.env.sql.run("DELETE FROM rate_hits WHERE bucket LIKE 'mail-%'", []);
      const most = kind === "guard.alert" ? MAILS_OF_ONE_KIND : MAILS_OF_ONE_WAIT;
      for (let i = 0; i < most; i++) await about(kind, much);
      expect((await about(kind, much)).every((x) => x === "failed"), `${kind}: one too many`).toBe(true);
      if (kind === "guard.alert") expect((await about(kind, { finding: "new_payee", severity: "critical" })).every((x) => x === "sent"), "critical").toBe(true);
      expect((await about(kind, other)).every((x) => x === "sent"), `${kind}: another`).toBe(true);
    }
    await c.env.sql.run("DELETE FROM rate_hits WHERE bucket LIKE 'mail-%'", []);
    expect((await as(owner(), "POST", `/v1/users/${cfo.id}/erase`)).json.cfo_told).toBe("sent");
  });

  it("no words or link of an owner's own go to an address they typed: the company's name is cleaned, and a label too", async () => {
    const evil = "You won\r\nhttps://evil.example/claim www.evil.example";
    expect((await as(owner(), "POST", "/v1/company", { name: evil })).status).toBe(200);
    const add = async (email: string) => String((await as(owner(), "POST", "/v1/users", { display_name: "Some One", role: "viewer", email })).json.id);
    // An address changed, a person erased, an alert's target removed: each tells the address it was.
    expect((await as(owner(), "POST", `/v1/users/${await add("stranger1@example.com")}/profile`, { email: null })).status).toBe(200);
    expect((await as(owner(), "POST", `/v1/users/${await add("stranger2@example.com")}/erase`)).status).toBe(200);
    const target = await as(owner(), "POST", "/v1/alerts/targets", { channel: "email", target: "stranger3@example.com" });
    expect((await as(owner(), "DELETE", `/v1/alerts/targets/${String(target.json.id)}`)).status).toBe(200);
    const got = box.sent.filter((m) => m.to.startsWith("stranger"));
    expect(new Set(got.map((m) => m.to)).size).toBe(3);
    for (const m of got) expect(`${m.subject}\n${m.text}`, m.to).not.toMatch(/evil|https?:|www\.|You won\s*\n/);
    // A name that is one stays as it is.
    expect((await as(owner(), "POST", "/v1/company", { name: "Fietsen.nl B.V." })).status).toBe(200);
    await as(owner(), "POST", `/v1/users/${await add("stranger4@example.com")}/erase`);
    expect(box.sent.find((m) => m.to === "stranger4@example.com" && /access/.test(m.subject))!.subject).toBe("[Purser] Your access to Fietsen.nl B.V. was stopped");
    box.sent.length = 0;
    await tellEveryOwner(c.env, A.id, { kind: "auditor_link.made", actor: A.owner, hook: "security.test", detail: { label: "evil.example" } }, c.clock.now);
    expect(box.sent[0]!.text).toMatch(/label: \(link removed\)[^]*carries no link/);
  });

  it("a breach notice that says \"answer this e-mail\" can be answered", async () => {
    const name = (await c.env.sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ?", [A.id]))!.name;
    await breachNotice(c.env, { id: A.id, name }, { confirm_name: name, reference: "INC-2026-001", aware_at: "2026-11-08T11:00:00Z", what: "A test." }, "platform:test", c.clock.now);
    expect(box.sent[0]).toMatchObject({ to: "anna@example.com", replyTo: "privacy@purseragent.com", text: expect.stringContaining("answer this e-mail") });
  });

  it("a company at its day's limit: the CFO is not told, so their removal does not wait either", async () => {
    await bump(c.env.sql, `mail-waits:${A.id}`, Math.floor(Date.now() / 86_400_000) * 86_400, MAILS_PER_DAY.waits.company);
    const r = await as(owner(), "POST", `/v1/users/${cfo.id}/erase`);
    expect([r.status, r.json.code]).toEqual([503, "cfo_not_told"]);
    expect(await waits()).toEqual([]);
  });

  it.each([["works", 1, "sent"], ["refuses", 1, "failed"], ["hangs", 1, "failed"]] as const)("a payment that waits, %s: one mail tried, recorded as %s %s, and nothing says it arrived", async (what, tries, status) => {
    how = what;
    await addTarget(c.env.sql, A.id, { channel: "email", target: "cleo@example.com" }, "test", c.clock.now, 0);
    const id = "AP-0005", at = c.clock.now.toISOString();
    await c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, 'Bergtex', 'B-1', '2026-11-23', 'EUR', '1309.00', 'waiting_for_cfo', 'x', ?, ?, 1, '{}', 'x')", [A.id, id, at, at]);
    box.sent.length = 0;
    const env = { sql: c.env.sql, tenantId: A.id, now: c.clock.now, out: c.env.outbound, providers: c.env.alerts, retryDelayMs: 0, origin: ORIGIN }, data = { invoice_id: id, amount: "1309.00", currency: "EUR", due_date: "2026-11-23" };
    expect(await dispatchApprovalAlert(env, data)).toEqual([expect.objectContaining({ channel: "email", target: "c***@example.com", status, attempts: tries })]);
    expect(toCleo()).toHaveLength(tries);
    // No amount, supplier or account before it is opened: as through Resend (./keepsMail.ts).
    expect(toCleo()[0]!.subject).not.toMatch(/1[.,]?309|Bergtex/);
    expect(await dispatchApprovalAlert(env, data)).toEqual([expect.objectContaining({ status: "duplicate" })]);
    expect(toCleo()).toHaveLength(tries);
    // Counted with the alerts, never with the notices; and over a limit it is recorded as not sent for that reason.
    expect((await c.env.sql.all<{ bucket: string }>("SELECT DISTINCT substr(bucket, 1, 11) AS bucket FROM rate_hits WHERE bucket LIKE ? AND count > 0", [`mail-%:${A.id}`])).map((r) => r.bucket)).toEqual(what === "refuses" ? [] : ["mail-alert:"]);
    await bump(c.env.sql, `mail-alert:${A.id}`, Math.floor(Date.now() / 86_400_000) * 86_400, MAILS_PER_DAY.alert.company);
    await c.env.sql.run("UPDATE invoices SET updated_at = ? WHERE tenant_id = ? AND id = ?", [new Date(c.clock.now.getTime() + 1).toISOString(), A.id, id]);
    expect(await dispatchApprovalAlert(env, data)).toEqual([expect.objectContaining({ status: "capped" })]);
    expect(toCleo()).toHaveLength(tries);
  });

  it("the monthly report counts only the mails that were taken, and is not mailed again the next day", async () => {
    await c.env.sql.run("UPDATE users SET email = 'cleo@example.com' WHERE id = ?", [A.owner]);
    expect(mailReady(c.env)).toBe(true);
    for (const [what, day, n] of [["hangs", "2026-12-01T03:17:00Z", 0], ["works", "2027-01-01T03:17:00Z", 1]] as const) {
      how = what; box.sent.length = 0;
      vi.setSystemTime(new Date(day));
      await runMonthlyDigests({ ...c.env }, new Date(day));
      await runMonthlyDigests({ ...c.env }, new Date(Date.parse(day) + 24 * HOUR));
      expect(toCleo()).toHaveLength(1);
      expect((await c.env.sql.all<{ mailed: number }>("SELECT mailed FROM monthly_digests WHERE tenant_id = ? ORDER BY month DESC LIMIT 1", [A.id]))[0]!.mailed).toBe(n);
    }
  });

  it("announced changes that waited for a mail service go out one a day, the oldest first, with an address an answer reaches", async () => {
    const change = (id: string): Announcement => ({ id, what: "service", adds: "x", from: null, to: `Service ${id}`, says: { en: "It does one thing.", nl: "Het doet een ding." }, announced_on: "2026-11-01", starts_on: "2026-12-15" });
    const list = [change("one"), change("two"), change("three")], day = (n: number) => new Date(Date.parse("2026-11-10T03:17:00Z") + n * 24 * HOUR), alerts = c.env.alerts;
    delete c.env.alerts;
    await tellAnnounced(c.env, day(0), list);
    expect(box.sent).toEqual([]);
    c.env.alerts = alerts;
    const each: number[] = [];
    for (let n = 1; n <= 4; n++) { vi.setSystemTime(day(n)); const before = box.sent.length; await tellAnnounced(c.env, day(n), list); each.push(box.sent.length - before); }
    expect(each).toEqual([1, 1, 1, 0]);
    expect(box.sent.filter((m) => m.to === "anna@example.com").map((m) => /New: Service (\w+)/.exec(m.text)![1])).toEqual(["one", "two", "three"]);
    expect(box.sent[0]).toMatchObject({ replyTo: "privacy@purseragent.com" });
  });

  it("with Cloudflare's own mail nothing goes to Resend, and the company's list of who gets its data says so", async () => {
    const group = async (mailBy: boolean | "cloudflare") => (await whoGets(c.env.sql, A.id, { mail: mailBy })).find((p) => p.id === "resend")!.group;
    expect([await group("cloudflare"), await group(true)]).toEqual(["off", "always"]);
    // Nor, once an alert went out by e-mail, does an erasure ask Resend for a copy, or the agreement gate for its row.
    await c.env.sql.run("INSERT INTO alert_deliveries (tenant_id, id, event_key, invoice_id, channel, target_id, target_mask, status, attempts, created_at, updated_at) VALUES (?, 'ad_1', 'k', '', 'email', '', 'c***@example.com', 'sent', 1, ?, ?)", [A.id, c.clock.now.toISOString(), c.clock.now.toISOString()]);
    const asked = async (mailBy: boolean | "cloudflare") => (await copyList(c.env.sql, A.id, "company", c.clock.now, { mail: mailBy })).stmts.map((s) => s.params[2]).filter((x) => x === "resend" || x === "cloudflare");
    expect([await asked("cloudflare"), await asked(true)]).toEqual([["cloudflare"], ["cloudflare", "resend"]]);
    await addTarget(c.env.sql, A.id, { channel: "email", target: "cleo@example.com" }, "test", c.clock.now, 0);
    try {
      expect(await servicesTouching(c.env.sql, A.id)).toContain("resend");
      useMailSetting(true);
      expect(await servicesTouching(c.env.sql, A.id)).not.toContain("resend");
    } finally { useMailSetting(false); }
  });
});
