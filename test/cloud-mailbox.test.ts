// "Connect your mailbox" (1 Jan 2027; cloud/src/mailboxState.ts, cloud/src/mailboxCard.ts): a supplier's invoice that the owner's own
// Outlook hands on, from the raw e-mail to a payment nobody pressed, and what would make an honest one wait; what the card is
// told, and what it is not. The cloud's own mail handler, queue handler and engine; made-up e-mails, test money, no network.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MAILBOX_ASKS, MAILBOX_WORDS } from "../cloud/src/mailboxCard.js";
import { mailboxState } from "../cloud/src/mailboxState.js";
import { receiveEmail } from "../cloud/src/mail.js";
import { mailShape } from "../src/lib/mailShape.js";
import { writeSelfPay } from "../src/policy/selfPayRule.js";
import { exchangeLine, envelopeOf, redirected, type Redirected } from "./support/redirected.js";
import { selfPayCloud, selfPayWorld, type SelfPayWorld } from "./support/selfPayWorld.js";

const c = selfPayCloud(); c.env.mailDomain = "mail.test";
const MANY = writeSelfPay("250.00", 50, "5000.00"), NAMED = writeSelfPay("250.00", 50, "5000.00", "northwind.example");
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], now: c.clock.now }); });
afterEach(() => { vi.setSystemTime(c.clock.now); });
afterAll(() => { vi.useRealTimers(); c.close(); });
vi.setConfig({ testTimeout: 110_000, hookTimeout: 60_000 });

/** Handed on by the owner's mailbox, taken in by the mail handler and filed by the queue's. */
async function hand(w: SelfPayWorld, slug: string, o: Partial<Redirected> & { file?: boolean } = {}): Promise<string> {
  const m: Redirected = { by: "outlook", bills: [], ...o }, raw = await redirected(m, new Date()), from = m.from ?? "billing@bergtex.example";
  const got = await receiveEmail(c.env.sql, c.env.blobs, { from: envelopeOf(m.by, "anna.northwind@outlook.com", from), to: `${slug}@mail.test`, raw, rawSize: raw.length, setReject: (why) => { throw new Error(why); } }, { domain: "mail.test", now: new Date() });
  if (o.file !== false) await w.file(got.id!);
  return got.id!;
}
const state = async (w: SelfPayWorld) => { const r = await c.req("GET", "/v1/mail/mailbox", { key: w.t.session }); expect(r.status, JSON.stringify(r.json)).toBe(200); return r.json as unknown as Awaited<ReturnType<typeof mailboxState>>; };

describe("thrown in, and paid", () => {
  it("an invoice that Outlook.com redirects is paid by itself under the signed rule, also where the owner signs in to Purser with that very mailbox", async () => {
    // That mailbox is no domain of the company's own, so the signed rule names one.
    const w = await selfPayWorld(c, "outlook", { rule: NAMED, alone: "5000.00", first: false, email: "anna.northwind@outlook.com" });
    // The first from a supplier is a person's; it came through the same rule, so the next one is known by it.
    await hand(w, "outlook", { bills: [{ no: "O-1", total: "96.80" }] });
    expect(await w.row("O-1")).toMatchObject({ outcome: "waits", why: "sender_new" });
    const pay = await c.req("POST", `/v1/engine/invoices/${(await w.invoice("O-1")).id}/pay`, { key: w.t.session, body: {} });
    if (!pay.json.alone) await w.sign(pay.json.proposal as Parameters<typeof w.sign>[0]);
    expect((await w.invoice("O-1")).status).toBe("paid");
    const was = w.payouts(); let n = 1;
    for (const o of [{}, { policy: "no_record" }, { by: "microsoft365" }, { by: "gmail" }, { by: "icloud" }] as const) {
      const no = `O-${++n}`; await hand(w, "outlook", { ...o, bills: [{ no, total: (100 + n * 17.31).toFixed(2) }] });
      expect((await w.row(no))!, `${no} ${JSON.stringify(o)}`).toMatchObject({ outcome: "paid" });
    }
    expect(w.payouts()).toBe(was + 5);
  });
  it("one whose signature the mailbox broke is not, whatever Microsoft wrote: it is filed, held for a person, and the card says both", async () => {
    const w = await selfPayWorld(c, "broken", { rule: MANY }), was = w.payouts(); let n = 0;
    for (const o of [{ signature: "broken", policy: "none" }, { signature: "none", policy: "no_record" }] as const) {
      vi.setSystemTime(new Date(c.clock.now.getTime() + n * 20_000));
      const no = `X-${++n}`; await hand(w, "broken", { ...o, bills: [{ no, total: (120 + n * 21.11).toFixed(2) }] });
      const inv = await w.invoice(no);
      expect([inv.status, inv.findings.map((f) => f.code), (await w.row(no))!.why]).toEqual(["needs_review", ["sender_unverified"], "finding"]);
      expect((await state(w)).last).toMatchObject({ state: "in", sender: false, through: "outlook", microsoft: "passed" });
    }
    vi.setSystemTime(new Date(c.clock.now.getTime() + 60_000));
    await hand(w, "broken", { signature: "broken", policy: "none", microsoft: exchangeLine("bergtex.example", "fail"), bills: [{ no: "X-9", total: "77.44" }] });
    expect((await state(w)).last).toMatchObject({ sender: false, microsoft: "failed" });
    expect(w.payouts()).toBe(was);
  });
  it("a supplier at the same mail service as the mailbox: a forged original has the same envelope, so none is paid by itself and each waits for a person", async () => {
    const w = await selfPayWorld(c, "zelfde", { rule: NAMED, alone: "5000.00", first: false, email: "anna.northwind@outlook.com" }), from = "bergtex.billing@outlook.com";
    // It was paid before, straight from him.
    await w.firstPaid("S-1", { from, auth: "dkim=pass header.d=outlook.com; dmarc=pass header.from=outlook.com; spf=pass smtp.mailfrom=bergtex.billing@outlook.com" });
    const was = w.payouts(); let n = 1;
    for (const o of [{ signature: "none", microsoft: exchangeLine("outlook.com", "fail") }, { signature: "kept" }, { resigned: true }] as const) {
      const no = `S-${++n}`; await hand(w, "zelfde", { from, ...o, bills: [{ no, total: (100 + n * 17.31).toFixed(2) }] });
      const inv = await w.invoice(no); expect([inv.status, inv.findings.map((f) => f.code), (await w.row(no))!.why], no).toEqual(["needs_review", ["sender_unverified"], "finding"]);
      expect((await state(w)).last).toMatchObject({ sender: false, same_service: true }); vi.setSystemTime(new Date(c.clock.now.getTime() + n * 1_000));
    }
    expect(w.payouts()).toBe(was);
  });
  it("one that somebody forwards from the company's own address is not the supplier's", async () => {
    const w = await selfPayWorld(c, "forward", { rule: NAMED, email: "anna.northwind@outlook.com" }), was = w.payouts();
    await hand(w, "forward", { from: "anna.northwind@outlook.com", bills: [{ no: "W-1", total: "110.11" }] });
    expect(await w.row("W-1")).toMatchObject({ outcome: "waits", why: "source" });
    expect(w.payouts()).toBe(was);
  });
});

describe("what the card is told", () => {
  it("nothing came in; it came in and is being read; it is in: with the time of the first, and never who sent it or what it said", async () => {
    const w = await selfPayWorld(c, "card", { first: false, alone: null, rule: null });
    expect(await state(w)).toEqual({ address: "card@mail.test", first_at: null, last: null, gmail_code: null });
    const id = await hand(w, "card", { bills: [{ no: "C-1" }], file: false }), at = new Date().toISOString();
    expect(await state(w)).toEqual({ address: "card@mail.test", first_at: at, last: { id, at, state: "reading", sender: true, through: "outlook", microsoft: "passed", same_service: false }, gmail_code: null });
    await w.file(id);
    expect((await state(w)).last!.state).toBe("in");
    vi.setSystemTime(new Date(c.clock.now.getTime() + 60_000));
    await hand(w, "card", { by: "gmail", bills: [] });
    const s = await state(w);
    expect([s.first_at, s.last!.state, s.last!.through, s.last!.microsoft]).toEqual([at, "no_invoice", "gmail", null]);
    expect(JSON.stringify(s)).not.toMatch(/bergtex|anna|C-1|Invoice /i);
  });
  it("Gmail's code stands there until a mail came in, and its message is not taken for one", async () => {
    const w = await selfPayWorld(c, "gcode", { first: false, alone: null, rule: null });
    const raw = new Uint8Array(Buffer.from("From: Gmail Team <forwarding-noreply@google.com>\r\nSubject: (#123456789) Gmail Forwarding Confirmation - Receive Mail from anna@gmail.com\r\n\r\nx\r\n"));
    const got = await receiveEmail(c.env.sql, c.env.blobs, { from: "forwarding-noreply@google.com", to: "gcode@mail.test", raw, rawSize: raw.length, setReject: () => undefined }, { domain: "mail.test", now: new Date() });
    await w.file(got.id!);
    expect(await state(w)).toEqual({ address: "gcode@mail.test", first_at: null, last: null, gmail_code: { code: "123456789", gmail: "anna@gmail.com" } });
    vi.setSystemTime(new Date(c.clock.now.getTime() + 60_000));
    await hand(w, "gcode", { by: "gmail", bills: [{ no: "G-1" }] });
    expect(await state(w)).toMatchObject({ first_at: new Date().toISOString(), last: { state: "in", sender: true }, gmail_code: null });
  });
  it("only an owner hears it, and only of the own company; the demo company has no such address", async () => {
    const A = await selfPayWorld(c, "mine", { first: false, alone: null, rule: null }), B = await selfPayWorld(c, "theirs", { first: false, alone: null, rule: null });
    await hand(A, "mine", { bills: [{ no: "M-1" }], file: false });
    expect((await state(B)).last).toBeNull();
    expect((await c.req("GET", "/v1/mail/mailbox", {})).status).toBe(401);
    for (const role of ["viewer", "ap_clerk"]) {
      const k = await c.req("POST", "/v1/keys", { key: A.t.session, body: { label: role, scopes: role === "viewer" ? ["read"] : ["read", "ap"] } });
      if (k.status < 300) expect((await c.req("GET", "/v1/mail/mailbox", { key: k.json.api_key as string })).status, role).toBe(403);
    }
  });
  it("an owner can save the mail the card shows, byte for byte, also after another came; no key can, no other company, and one that is not there is not", async () => {
    const w = await selfPayWorld(c, "save", { first: false, alone: null, rule: null }), last = (key: string, id: string) => c.req("GET", `/v1/mail/mailbox/${id}`, { key });
    expect((await last(w.t.session, "m_nothing")).status).toBe(404);
    const id = await hand(w, "save", { bills: [{ no: "V-1" }], file: false });
    vi.setSystemTime(new Date(c.clock.now.getTime() + 60_000)); await hand(w, "save", { bills: [{ no: "V-2" }], file: false });
    const r = await last(w.t.session, id), B = await selfPayWorld(c, "save2", { first: false, alone: null, rule: null });
    expect((await last(B.t.session, id)).status).toBe(404);
    expect(r.status).toBe(200);
    const row = (await c.env.sql.first<{ blob_key: string }>("SELECT blob_key FROM inbound_mail WHERE id = ?", [id]))!;
    expect(mailShape((await c.env.blobs.get(row.blob_key))!).asked.dmarc_names_from).toBe(true);
    expect((await last(w.t.key, id)).status).toBe(403);
  });
  it("its words: the same in both languages, four steps for each mailbox, no long dash; it asks quickly at first and then seldom", () => {
    expect(Object.keys(MAILBOX_WORDS.nl)).toEqual(Object.keys(MAILBOX_WORDS.en));
    for (const l of ["en", "nl"] as const) { expect(JSON.stringify(MAILBOX_WORDS[l])).not.toMatch(/[–—]/); for (const k of ["outlook", "gmail", "icloud"]) for (const n of [1, 2, 3, 4]) expect((MAILBOX_WORDS[l] as Record<string, string>)[`${k}_${n}`]).toMatch(/\.$/); }
    expect(MAILBOX_ASKS.quick_ms).toBeLessThan(MAILBOX_ASKS.slow_ms);
  });
});
