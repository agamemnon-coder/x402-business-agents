// A pilot request that arrives (30 Nov, the owner): /business's form posts to the kit11 Worker, which checks it, limits
// it per network address and per e-mail address, keeps one request for a double click or a resubmit, stores only its
// fields with the time and a reference, deletes it after 12 months, and lets only the owner (the relay token) read it
// back. Over an in-memory SQLite, as the Durable Object's SQL runs it.
// 10 Dec (the owner: "just fill in their e-mail and name and then boom, sent to me"): two fields, name and work e-mail,
// parsed with zod, strict (any other field refused); each stored request tells the owner at once on PILOT_NTFY_URL, and
// with no channel set it is stored and answered all the same. Fakes only: no network.
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { sqlOver } from "./support/trySign.js";
import { DAY_CAP, FAILS_MAX, IDEM_WINDOW_MS, NOTIFY_TIMEOUT_MS, PER_EMAIL_DAY, PILOT_CHANNEL_ENV, PilotDesk, RATE_MAX, RATE_WINDOW_MS, isPilotPath, pilotAlerting, pilotNotifier, type OwnerMail, type PilotNotifier } from "../worker/src/pilotDesk.js";
import { EMAIL_SHAPE, PILOT_FORM_FIELDS, PILOT_LIMITS, PILOT_REPLY_WORKING_DAYS, PILOT_REQUEST_PATH, PILOT_REQUESTS_ADMIN_PATH, PILOT_RETENTION_DAYS, REFERENCE, UNASKED, pilotPing, checkPilotRequest, newReference, pilotNoticeWords, receivedLine } from "../src/business/pilotRequest.js";
import type { Notice } from "../src/ops/uptime.js";
import { schemaTables } from "./support/schemaTables.js";
/** Without PILOT_SEAL_KEY the owner's read says so (worker/src/pilotSeal.ts; test/pilot-seal.test.ts). */
const NO_SEAL_KEY = "PILOT_SEAL_KEY is not set: names, e-mail addresses, sample invoices and optional fields are stored unsealed";

const BASE = "https://kit11.example.workers.dev";
const TOKEN = "relay-token-for-tests";
const T0 = new Date("2026-11-30T09:00:00Z");
const GOOD = { name: "Ada Jansen", email: "Ada@Northwind.example" };

/** A desk over an in-memory database; `notify` stands in for the owner's channel (none by default), `logs` keeps its log lines. */
function world(o: { notify?: PilotNotifier | null } = {}) {
  const db = new Database(":memory:");
  let clock = T0;
  const logs: Record<string, unknown>[] = [];
  const d = new PilotDesk(sqlOver(db), { adminToken: TOKEN, now: () => clock, notify: o.notify ?? null, log: (l) => { if (l.event !== "pilot_stored_unsealed") logs.push(l); } }); // no seal key here: that line is pilot-seal.test.ts's
  return { d, db, logs, at: (t: Date) => { clock = t; }, later: (ms: number) => { clock = new Date(clock.getTime() + ms); } };
}
type Answer = { channel: "ntfy"; ok: boolean; status: number; error: string | null }[];
/** The owner's channel, faked: every notice it is given, and what it answers. */
function channel(answer: () => Promise<Answer> = async () => [{ channel: "ntfy", ok: true, status: 200, error: null }]) {
  const sent: Notice[] = [];
  const mails: OwnerMail[] = [];
  const notify: PilotNotifier = (n, mail) => { sent.push(n); if (mail) mails.push(mail); return answer(); };
  return { sent, mails, notify };
}
let ipN = 0;
const freshIp = () => `198.51.100.${(++ipN % 250) + 1}`;
const post = (d: PilotDesk, body: unknown, o: { ip?: string; origin?: string | null; type?: string } = {}) => d.fetch(new Request(`${BASE}${PILOT_REQUEST_PATH}`, {
  method: "POST",
  headers: { "content-type": o.type ?? "application/json", "cf-connecting-ip": o.ip ?? freshIp(), ...(o.origin === null ? {} : { origin: o.origin ?? BASE }) },
  body: typeof body === "string" ? body : JSON.stringify(body),
}));
const read = (d: PilotDesk, token: string | null = TOKEN, ip = "192.0.2.7") => d.fetch(new Request(`${BASE}${PILOT_REQUESTS_ADMIN_PATH}`, { headers: { "cf-connecting-ip": ip, ...(token === null ? {} : { authorization: `Bearer ${token}` }) } }));
const rows = (db: Database.Database) => db.prepare("SELECT * FROM pilot_requests").all() as Record<string, unknown>[];

describe("checking a pilot request", () => {
  it("needs a name and an e-mail address of an e-mail's shape, and nothing else", () => {
    expect(checkPilotRequest(GOOD)).toEqual({ ok: true, value: { ...GOOD, email: "ada@northwind.example" } });
    expect(checkPilotRequest({ ...GOOD, website: "", idempotency_key: "" })).toEqual({ ok: true, value: { ...GOOD, email: "ada@northwind.example" } });
    expect(checkPilotRequest({})).toEqual({ ok: false, errors: { name: "required", email: "required" } });
    expect(checkPilotRequest({ name: "Ada" })).toEqual({ ok: false, errors: { email: "required" } });
    expect(checkPilotRequest({ email: "ada@northwind.example" })).toEqual({ ok: false, errors: { name: "required" } });
    expect(checkPilotRequest({ ...GOOD, email: "   " })).toEqual({ ok: false, errors: { email: "required" } });
    for (const odd of [null, "x", 42, [GOOD]]) expect(checkPilotRequest(odd)).toEqual({ ok: false, errors: { name: "required", email: "required" } });
    for (const bad of ["ada", "ada@", "@northwind.example", "ada@northwind", "ada @northwind.example", "a,b@northwind.example", "ada@northwind.example\nBcc: x@y.z", "<ada@x.example>"]) {
      expect({ bad, r: checkPilotRequest({ ...GOOD, email: bad }) }).toEqual({ bad, r: { ok: false, errors: { email: expect.any(String) } } });
    }
    for (const ok of ["ada@northwind.example", "ada.jansen+pilot@mail.northwind.co.uk", "x@a-b.io"]) expect(EMAIL_SHAPE.test(ok)).toBe(true);
  });

  // 10 Dec (the owner): strict. The company and the message of 30 Nov, or any other field, are refused, not dropped.
  it("refuses any field it does not ask for, the company and the message of 30 Nov included, and a hidden one of the wrong kind", () => {
    // 20 Dec 2026: and the sign-in's ticket (worker/src/pilotSignin.ts), checked by the desk and never kept.
    expect(PILOT_FORM_FIELDS).toEqual(["name", "email", "phone", "residence", "comments", "invoice", "website", "idempotency_key", "pow", "signin"]);
    for (const extra of [{ company: "Northwind B.V." }, { message: "Hello" }, { invoices: "100–500" }, { role: "CFO" }, JSON.parse('{"__proto__": "x"}') as Record<string, string>]) {
      const body = { ...GOOD };
      for (const [k, v] of Object.entries(extra)) Object.defineProperty(body, k, { value: v, enumerable: true });
      expect({ extra: Object.keys(extra), r: checkPilotRequest(body) }).toEqual({ extra: Object.keys(extra), r: { ok: false, errors: { fields: UNASKED } } });
    }
    expect(checkPilotRequest({ ...GOOD, website: 3 })).toMatchObject({ ok: false, errors: { fields: expect.any(String) } });
    expect(checkPilotRequest({ ...GOOD, idempotency_key: "k".repeat(129) })).toMatchObject({ ok: false, errors: { fields: expect.any(String) } });
    // Faults in the fields and an unasked field together: each said.
    expect(checkPilotRequest({ email: "bad", company: "x" })).toEqual({ ok: false, errors: { name: "required", email: "not an e-mail address", fields: UNASKED } });
  });

  it("holds each field to its length and to one line", () => {
    expect(PILOT_LIMITS).toEqual({ name: 200, email: 254, phone: 32, residence: 100, comments: 1000 });
    expect(checkPilotRequest({ ...GOOD, name: "a".repeat(201) })).toEqual({ ok: false, errors: { name: "at most 200 characters" } });
    expect(checkPilotRequest({ ...GOOD, email: `${"a".repeat(64)}@${"b".repeat(60)}.${"c".repeat(60)}.${"d".repeat(60)}.example` })).toEqual({ ok: false, errors: { email: "at most 254 characters" } });
    expect(checkPilotRequest({ ...GOOD, name: "a".repeat(200) }).ok).toBe(true);
    const v = checkPilotRequest({ ...GOOD, name: " Eve\r\nBcc: x\u0007 " });
    expect(v).toEqual({ ok: true, value: { email: "ada@northwind.example", name: "Eve Bcc: x" } });
    expect(checkPilotRequest({ ...GOOD, name: 42 })).toEqual({ ok: false, errors: { name: "required" } });
  });

  it("answers with a reference a person can read out, and the working days the team replies in", () => {
    expect(newReference()).toMatch(REFERENCE);
    expect(newReference(new Uint8Array(10))).toBe("PR-AAAAAAAAAA");
    expect(PILOT_REPLY_WORKING_DAYS).toBe(3);
    expect(receivedLine("PR-ABCDEFGHJK")).toBe("Received — we'll reply within 3 working days. Your reference: PR-ABCDEFGHJK.");
  });
});

describe("the Worker's pilot desk", () => {
  it("stores a good request with only its two fields, the time and its reference, and answers it", async () => {
    const { d, db } = world();
    const r = await post(d, { ...GOOD, website: "", idempotency_key: "k".repeat(24) });
    expect(r.status).toBe(201);
    const b = await r.json() as { received: boolean; reference: string; reply_within_working_days: number; message: string };
    expect(b.received).toBe(true);
    expect(b.reference).toMatch(REFERENCE);
    expect(b).toEqual({ received: true, reference: b.reference, reply_within_working_days: PILOT_REPLY_WORKING_DAYS, message: receivedLine(b.reference) });
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(rows(db)).toEqual([{ ref: b.reference, name: GOOD.name, company: "", email: "ada@northwind.example", message: "", at: T0.getTime() }]);
    // Nothing else of the visitor's is kept with it: the table has exactly these columns (company and message are the
    // 30 Nov columns, kept so a Durable Object that holds the table needs no migration; empty since 10 Dec).
    expect([...schemaTables().get("pilot_requests")!.columns].sort()).toEqual(["at", "company", "email", "message", "name", "ref"]);
  });

  it("refuses what is not a good request, and stores nothing", async () => {
    const { d, db } = world();
    const bad = await post(d, { ...GOOD, email: "not-an-address" });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ fields: { email: "not an e-mail address" } });
    for (const body of [{ name: GOOD.name }, { email: GOOD.email }, { ...GOOD, email: "" }]) expect((await post(d, body)).status).toBe(400);
    // 10 Dec: a field not asked for (the company and the message of 30 Nov too) is refused, as JSON and as a form.
    const extra = await post(d, { ...GOOD, company: "Northwind B.V.", message: "We pay 300 supplier invoices a month." });
    expect(extra.status).toBe(400);
    expect(await extra.json()).toMatchObject({ fields: { fields: UNASKED } });
    expect((await post(d, new URLSearchParams({ ...GOOD, invoices: "100" }).toString(), { type: "application/x-www-form-urlencoded" })).status).toBe(400);
    expect((await post(d, GOOD, { origin: "https://evil.example" })).status).toBe(403);
    expect((await post(d, GOOD, { origin: null })).status).toBe(403);
    // A plain form post from another site, the classic cross-site request (why ZAP's 10202 is accepted, .zap/rules.tsv).
    const asForm = { type: "application/x-www-form-urlencoded" };
    expect((await post(d, new URLSearchParams(GOOD).toString(), { ...asForm, origin: "https://evil.example" })).status).toBe(403);
    expect((await post(d, new URLSearchParams(GOOD).toString(), { ...asForm, origin: "null" })).status).toBe(403);
    expect((await post(d, new URLSearchParams(GOOD).toString(), { ...asForm, origin: null })).status).toBe(403);
    expect((await post(d, JSON.stringify(GOOD), { type: "text/plain" })).status).toBe(415);
    expect((await post(d, "{not json")).status).toBe(400);
    expect((await post(d, { ...GOOD, name: "m".repeat(3_100_000) })).status).toBe(413);
    expect((await d.fetch(new Request(`${BASE}${PILOT_REQUEST_PATH}`))).status).toBe(405);
    expect(rows(db)).toEqual([]);
  });

  it("takes a plain form post (no script) and answers it with a plain page and the reference", async () => {
    const { d, db } = world();
    const form = new URLSearchParams({ ...GOOD, idempotency_key: "" }).toString();
    const r = await post(d, form, { type: "application/x-www-form-urlencoded" });
    expect(r.status).toBe(201);
    expect(r.headers.get("content-type")).toMatch(/^text\/html/);
    expect(r.headers.get("content-security-policy")).toBe("default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    const html = await r.text();
    const ref = String(rows(db)[0]!.ref);
    expect(html).toContain(`<p>${receivedLine(ref)}</p>`);
    expect(html).not.toMatch(/<script|<style|<img/);
    // Its refusals are pages too, never a visitor's words as markup.
    const bad = await post(d, new URLSearchParams({ ...GOOD, email: "<b>x</b>" }).toString(), { type: "application/x-www-form-urlencoded" });
    expect(bad.status).toBe(400);
    expect(await bad.text()).not.toContain("<b>x</b>");
  });

  it("keeps one request for a double click or a resubmit within the window: the same key or the same fields", async () => {
    const { d, db, later } = world();
    const key = "pilot_form_key_0123456789";
    const [a, b] = await Promise.all([post(d, { ...GOOD, idempotency_key: key }), post(d, { ...GOOD, idempotency_key: key })]);
    const refs = [((await a.json()) as { reference: string }).reference, ((await b.json()) as { reference: string }).reference];
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(refs[0]).toBe(refs[1]);
    // Without a key (a page without script), the same two fields within the window are the same request too.
    const c = await post(d, { ...GOOD, email: "ada@northwind.example" });
    expect(c.status).toBe(200);
    expect(((await c.json()) as { reference: string }).reference).toBe(refs[0]);
    expect(rows(db)).toHaveLength(1);
    // A changed name is a new request; after the window the same one is too.
    expect((await post(d, { ...GOOD, name: "Ada J." })).status).toBe(201);
    later(IDEM_WINDOW_MS + 1);
    expect((await post(d, GOOD)).status).toBe(201);
    expect(rows(db)).toHaveLength(3);
    // The keys go after their window: none outlives it.
    later(IDEM_WINDOW_MS + 1);
    d.prune();
    expect(db.prepare("SELECT COUNT(*) AS n FROM pilot_idem").get()).toEqual({ n: 0 });
  });

  // Review of 22 Dec 2026, finding 24: after a sign-in the form sends itself with the name and the e-mail alone. Sent
  // again with an invoice, a number or a comment, that was answered "already received" and dropped.
  it("keeps a second request that has more in it: the invoice, the number and the comment are stored and the owner is told", async () => {
    const told = channel();
    const { d, db } = world({ notify: told.notify });
    const first = await post(d, { ...GOOD, idempotency_key: "first_form_key_00001" });
    expect(first.status).toBe(201);
    const pdf = (words: string) => ({ name: "march.pdf", data: Buffer.from(`%PDF-1.7\n${words}\n%%EOF`).toString("base64") });
    const more = { ...GOOD, phone: "+31 20 555 0100", residence: "Utrecht", comments: "Please look at this one.", invoice: pdf("one") };
    const second = await post(d, { ...more, idempotency_key: "second_form_key_0002" });
    expect(second.status).toBe(201);
    const ref = ((await second.json()) as { reference: string }).reference;
    expect(ref).not.toBe(((await first.json()) as { reference: string }).reference);
    expect(db.prepare("SELECT phone, residence, comments FROM pilot_extra WHERE ref = ?").get(ref)).toEqual({ phone: more.phone, residence: more.residence, comments: more.comments });
    expect(db.prepare("SELECT name FROM pilot_files WHERE ref = ?").get(ref)).toEqual({ name: "march.pdf" });
    expect(told.sent).toHaveLength(2);
    // The very same again, under any key, is still one request; a file changed inside, or one field more, is not.
    expect((await post(d, { ...more, idempotency_key: "third_form_key_00003" })).status).toBe(200);
    expect(rows(db)).toHaveLength(2);
    expect((await post(d, { ...more, invoice: pdf("two"), idempotency_key: "second_form_key_0002" })).status).toBe(201);
    expect(told.sent).toHaveLength(3);
  });

  it("limits each network address in the window, a refused attempt included, and each e-mail address a day", async () => {
    const { d, db, later } = world();
    const ip = "203.0.113.50";
    for (let i = 0; i < RATE_MAX - 1; i++) expect((await post(d, { ...GOOD, email: `p${i}@northwind.example` }, { ip })).status).toBe(201);
    expect((await post(d, { ...GOOD, email: "bad" }, { ip })).status).toBe(400);
    expect((await post(d, { ...GOOD, email: "late@northwind.example" }, { ip })).status).toBe(429);
    // An IPv6 address counts by its /64.
    for (let i = 0; i < RATE_MAX; i++) await post(d, { ...GOOD, email: `v6-${i}@northwind.example` }, { ip: `2001:db8:1:2::${i + 1}` });
    expect((await post(d, { ...GOOD, email: "v6-x@northwind.example" }, { ip: "2001:db8:1:2:ffff::9" })).status).toBe(429);
    later(RATE_WINDOW_MS + 1);
    expect((await post(d, { ...GOOD, email: "late@northwind.example" }, { ip })).status).toBe(201);
    // One e-mail address: PER_EMAIL_DAY a day, whatever address it comes from.
    const one = { ...GOOD, email: "same@northwind.example" };
    for (let i = 0; i < PER_EMAIL_DAY; i++) expect((await post(d, { ...one, name: `Ada ${i}` })).status).toBe(201);
    expect((await post(d, { ...one, name: "Ada again" })).status).toBe(429);
    expect(rows(db).filter((r) => r.email === "same@northwind.example")).toHaveLength(PER_EMAIL_DAY);
    expect(DAY_CAP).toBe(200);
  });

  it("deletes a request after 12 months, on any request and on the hourly job", async () => {
    const { d, db, at } = world();
    await post(d, GOOD);
    expect(PILOT_RETENTION_DAYS).toBe(365);
    at(new Date(T0.getTime() + PILOT_RETENTION_DAYS * 86_400_000 - 1));
    expect(d.prune()).toEqual({ requests: 0 });
    expect(rows(db)).toHaveLength(1);
    at(new Date(T0.getTime() + PILOT_RETENTION_DAYS * 86_400_000 + 1));
    expect(d.prune()).toEqual({ requests: 1 });
    expect(rows(db)).toEqual([]);
    // Any request prunes first: the owner's read never shows one past its time.
    const w = world();
    await post(w.d, GOOD);
    w.at(new Date(T0.getTime() + 400 * 86_400_000));
    expect(((await (await read(w.d)).json()) as { requests: unknown[] }).requests).toEqual([]);
  });

  it("lets only the owner read the requests back, with the relay token; wrong tokens are counted and then refused", async () => {
    const { d } = world();
    const ref = ((await (await post(d, GOOD)).json()) as { reference: string }).reference;
    expect((await read(d, null)).status).toBe(401);
    expect((await read(d, "wrong")).status).toBe(401);
    const ok = await read(d);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(await ok.json()).toEqual({ requests: [{ reference: ref, name: GOOD.name, email: "ada@northwind.example", received_at: T0.toISOString(), status: "new" }], counts: { new: 1, replied: 0, done: 0, spam: 0 }, funnel: expect.any(Array), kept_days: 365, channels: [], channel_problems: [NO_SEAL_KEY], sealing: { on: false, problem: NO_SEAL_KEY, unsealed: { files: 0, fields: 0, who: 1 }, under_previous_key: null, previous_key: null } });
    // No token configured: nobody reads.
    const none = new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: "" });
    expect((await read(none, "")).status).toBe(401);
    // Guessing is slowed: after FAILS_MAX failures in the window the address is refused, even with the right token.
    const ip = "192.0.2.99";
    for (let i = 0; i < FAILS_MAX; i++) await read(d, `guess-${i}`, ip);
    expect((await read(d, TOKEN, ip)).status).toBe(429);
    // POST is the owner's status change (test/pilot-inbox.test.ts): without a JSON body it is refused; other methods are 405.
    expect((await d.fetch(new Request(`${BASE}${PILOT_REQUESTS_ADMIN_PATH}`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}` } }))).status).toBe(415);
    expect((await d.fetch(new Request(`${BASE}${PILOT_REQUESTS_ADMIN_PATH}`, { method: "PUT", headers: { authorization: `Bearer ${TOKEN}` } }))).status).toBe(405);
  });

  // 30 Nov (the owner): a honeypot beside the limits. Filled, the answer has the same status and shape as a stored
  // request's, a reference included; nothing is stored and nothing counts toward any address's or e-mail's limits.
  it("answers a filled honeypot as a success, stores nothing and counts nothing; an empty one is a normal request", async () => {
    const { d, db } = world();
    const ip = "203.0.113.77";
    for (let i = 0; i < RATE_MAX + PER_EMAIL_DAY + 2; i++) {
      const r = await post(d, { ...GOOD, name: `bot ${i}`, website: "https://spam.example" }, { ip });
      expect(r.status).toBe(201);
      const b = await r.json() as { received: boolean; reference: string; reply_within_working_days: number; message: string };
      expect(Object.keys(b)).toEqual(["received", "reference", "reply_within_working_days", "message"]);
      expect(b.reference).toMatch(REFERENCE);
      expect(b.message).toBe(receivedLine(b.reference));
    }
    expect(rows(db)).toEqual([]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM hits").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM pilot_idem").get()).toEqual({ n: 0 });
    // The same address and e-mail address, with the honeypot empty, are untouched by it.
    const ok = await post(d, { ...GOOD, website: "" }, { ip });
    expect(ok.status).toBe(201);
    expect(rows(db)).toHaveLength(1);
    expect(Object.keys(rows(db)[0]!)).not.toContain("website");
    // A plain form post with it filled gets the same page a stored one gets.
    const form = await post(d, new URLSearchParams({ ...GOOD, website: "x" }).toString(), { type: "application/x-www-form-urlencoded" });
    expect(form.status).toBe(201);
    expect(await form.text()).toMatch(/<h1>Received<\/h1><p>Received — we'll reply within 3 working days\. Your reference: PR-[A-Z2-9]{10}\.<\/p>/);
    expect(rows(db)).toHaveLength(1);
  });

  // A request stored before 10 Dec keeps its company and message until its 12 months are up; the owner still reads them.
  it("shows the owner a request stored before 10 Dec with its company and message, and a new one without", async () => {
    const { d, db } = world();
    db.prepare("INSERT INTO pilot_requests (ref, name, company, email, message, at) VALUES (?, ?, ?, ?, ?, ?)").run("PR-AAAAAAAAAA", "Old", "Northwind B.V.", "old@northwind.example", "Hello", T0.getTime() - 1000);
    const ref = ((await (await post(d, GOOD)).json()) as { reference: string }).reference;
    expect(((await (await read(d)).json()) as { requests: unknown[] }).requests).toEqual([
      { reference: ref, name: GOOD.name, email: "ada@northwind.example", received_at: T0.toISOString(), status: "new" },
      { reference: "PR-AAAAAAAAAA", name: "Old", email: "old@northwind.example", company: "Northwind B.V.", message: "Hello", received_at: new Date(T0.getTime() - 1000).toISOString(), status: "new" },
    ]);
  });

  it("answers its two paths only", () => {
    expect([PILOT_REQUEST_PATH, PILOT_REQUESTS_ADMIN_PATH].map(isPilotPath)).toEqual([true, true]);
    expect(["/api/pilot", "/api/pilot-request/x", "/api/snapshot"].map(isPilotPath)).toEqual([false, false, false]);
  });
});

// 10 Dec (the owner: "boom, sent to me"): each stored request tells the owner at once, once, with only the reference, the
// name and the work e-mail address; a repeat, a refusal and the honeypot tell nobody; with no channel set the request is
// still stored and answered; a channel that fails changes nothing for the visitor; no log line carries the person.
describe("the owner is told of each stored request", () => {
  it("sends one notice per stored request: the reference and the link to a messenger, the person's words to the owner's own e-mail only", async () => {
    const ch = channel();
    const { d, db, logs } = world({ notify: ch.notify });
    const r = await post(d, { ...GOOD, website: "", idempotency_key: "owner_notice_key_0001" });
    expect(r.status).toBe(201);
    const { reference } = (await r.json()) as { reference: string };
    expect(rows(db)).toHaveLength(1);
    expect(ch.sent).toHaveLength(1);
    const n = ch.sent[0]!;
    // The channels of other companies: that there is one, its reference and where to read it. Nothing of the person.
    expect(n).toEqual({ id: `pilot:${reference}`, key: "pilot", kind: "info", at: T0.toISOString(), subject: `New pilot request ${reference}`, text: `Reference: ${reference}\nRead it: https://purseragent.com/inbox` });
    // The owner's own e-mail in full.
    expect(ch.mails).toEqual([{ ...pilotNoticeWords(reference, { name: GOOD.name, email: "ada@northwind.example" }, T0.toISOString()), replyTo: "ada@northwind.example", file: undefined }]);
    expect(ch.mails[0]!.subject).toBe(`Purser pilot request ${reference}`);
    expect(ch.mails[0]!.text).toBe(`New pilot request from /business.\n\nName: Ada Jansen\nWork e-mail: ada@northwind.example\nReceived: ${T0.toISOString()}\nReference: ${reference}`);
    // The log says the reference and that it went; never the name or the e-mail address.
    expect(logs).toEqual([{ level: "info", event: "pilot_request_stored", reference, notified: true, deliveries: [{ channel: "ntfy", status: 200, error: null }] }]);
    expect(JSON.stringify(logs)).not.toMatch(/northwind|Ada/i);
  });

  it("tells nobody of a repeat, a refusal or a filled honeypot", async () => {
    const ch = channel();
    const { d, db } = world({ notify: ch.notify });
    const key = "owner_notice_key_0002";
    await post(d, { ...GOOD, idempotency_key: key });
    expect((await post(d, { ...GOOD, idempotency_key: key })).status).toBe(200);
    expect((await post(d, GOOD)).status).toBe(200);
    expect((await post(d, { ...GOOD, email: "bad" })).status).toBe(400);
    expect((await post(d, { ...GOOD, company: "x" })).status).toBe(400);
    expect((await post(d, { ...GOOD, website: "https://spam.example" })).status).toBe(201);
    expect((await post(d, GOOD, { origin: "https://evil.example" })).status).toBe(403);
    expect([rows(db).length, ch.sent.length]).toEqual([1, 1]);
    // A second, different request is a second notice.
    expect((await post(d, { ...GOOD, email: "piet@northwind.example" })).status).toBe(201);
    expect([rows(db).length, ch.sent.length]).toEqual([2, 2]);
  });

  it("with no channel set, stores the request and answers \"Received\" all the same, and says so in the log", async () => {
    const { d, db, logs } = world({ notify: null });
    const r = await post(d, GOOD);
    expect(r.status).toBe(201);
    const b = (await r.json()) as { reference: string; message: string };
    expect(b.message).toBe(receivedLine(b.reference));
    expect(rows(db)).toHaveLength(1);
    expect(logs).toEqual([{ level: "info", event: "pilot_request_stored", reference: b.reference, notified: false, reason: "no channel set (PILOT_NTFY_URL, PILOT_TELEGRAM_*, PILOT_WHATSAPP_*, PILOT_EMAIL_TO)" }]);
    // The environment without the secret gives no notifier at all.
    expect(pilotNotifier({}, async () => { throw new Error("no network in tests"); })).toBeNull();
    expect(pilotAlerting({}).ok).toBe(false);
  });

  it("when the channel fails or throws, the request is stored and answered all the same, and the log says it was not delivered", async () => {
    for (const answer of [async (): Promise<Answer> => [{ channel: "ntfy", ok: false, status: 500, error: "HTTP 500" }], async (): Promise<Answer> => { throw new TypeError("network down"); }]) {
      const ch = channel(answer);
      const { d, db, logs } = world({ notify: ch.notify });
      const r = await post(d, GOOD);
      expect(r.status).toBe(201);
      expect([rows(db).length, ch.sent.length]).toEqual([1, 1]);
      expect(logs[0]).toMatchObject({ level: "warn", event: "pilot_request_stored", notified: false });
      expect(JSON.stringify(logs)).not.toMatch(/northwind|Ada/i);
    }
  });

  it("reads the channel from the Worker secrets PILOT_NTFY_URL and PILOT_NTFY_TOKEN, https only, and posts the notice to ntfy", async () => {
    expect(PILOT_CHANNEL_ENV).toEqual({ ntfy: { url: "PILOT_NTFY_URL", token: "PILOT_NTFY_TOKEN" } });
    // 10 Dec, the owner: the same ntfy topic. With no pilot topic set, the uptime monitor's topic receives the notice;
    // a pilot topic, when set, wins; neither set, nobody is told.
    const seen: string[] = [];
    const rec = async (url: string) => { seen.push(url); return new Response("{}", { status: 200 }); };
    await pilotNotifier({ UPTIME_NTFY_URL: "https://ntfy.example/uptime" }, rec)!({ id: "n1", key: "k", kind: "info", at: "2026-12-10T00:00:00.000Z", subject: "t", text: "b" });
    await pilotNotifier({ UPTIME_NTFY_URL: "https://ntfy.example/uptime", PILOT_NTFY_URL: "https://ntfy.example/pilots" }, rec)!({ id: "n1", key: "k", kind: "info", at: "2026-12-10T00:00:00.000Z", subject: "t", text: "b" });
    expect(seen).toEqual(["https://ntfy.example/uptime", "https://ntfy.example/pilots"]);
    expect(pilotNotifier({ UPTIME_SLACK_URL: "https://hooks.example/x" }, rec)).toBeNull();
    expect(pilotNotifier({ PILOT_NTFY_URL: "http://ntfy.example/topic" }, async () => new Response(null))).toBeNull();
    expect(pilotAlerting({ PILOT_NTFY_URL: "http://ntfy.example/topic" }).problems).toEqual(["PILOT_NTFY_URL is not https"]);
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFake = async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response("{}", { status: 200 }); };
    const notify = pilotNotifier({ PILOT_NTFY_URL: "https://ntfy.example/purser-pilots-x7", PILOT_NTFY_TOKEN: "fake-ntfy-token-for-tests" }, fetchFake)!;
    const ch = { sent: 0 };
    const { d, logs } = world({ notify: async (n) => { ch.sent++; return notify(n); } });
    const ref = ((await (await post(d, GOOD)).json()) as { reference: string }).reference;
    expect(ch.sent).toBe(1);
    expect(calls).toHaveLength(1);
    const { url, init } = calls[0]!;
    expect(url).toBe("https://ntfy.example/purser-pilots-x7");
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("manual");
    expect(init.headers).toEqual({ authorization: "Bearer fake-ntfy-token-for-tests", "content-type": "text/plain; charset=utf-8", title: `New pilot request ${ref}`, priority: "high", tags: "inbox_tray" });
    expect(init.body).toBe(pilotPing(ref, T0.toISOString()).text);
    expect(logs[0]).toMatchObject({ notified: true, reference: ref });
    expect(JSON.stringify(logs)).not.toMatch(/fake-ntfy-token-for-tests|ntfy\.example|northwind/);
    // The visitor waits at most this long for the channel.
    expect(NOTIFY_TIMEOUT_MS).toBeLessThanOrEqual(5_000);
  });
});
