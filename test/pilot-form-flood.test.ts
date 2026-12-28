// The pilot form under one sender's flood (24 Dec 2026). The bot check costs a script little: from one address, with a
// new e-mail address each time, 20 sample invoices and then 200 requests filled the day in hours, and every real visitor
// after that was turned away. Now one network address, and one IPv6 /48, has its own share of the day; and past the
// day's number a request is still stored, without a mail, up to a hard ceiling.
// Breaks if one address can fill the day, if a real request after a flood is refused, or if storage has no bound.
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { PILOT_REQUEST_PATH } from "../src/business/pilotRequest.js";
import { addressKey, networkKey, withAddressKey } from "../worker/src/edgeLimit.js";
import { ADDRESS_DAY, ADDRESS_FILES_DAY, DAY_CAP, DAY_CEILING, INVOICE_DAY_CAP, NETWORK_DAY, PilotDesk, RATE_MAX, RATE_WINDOW_MS } from "../worker/src/pilotDesk.js";
import type { Sql } from "../worker/src/core.js";

const BASE = "https://purseragent.com";
const T0 = Date.parse("2026-12-24T00:00:00Z");
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF").toString("base64");
function world() {
  const db = new Database(":memory:");
  const sql = { exec(q: string, ...b: unknown[]) { const s = db.prepare(q), v = b.map((x) => (x instanceof ArrayBuffer ? Buffer.from(x) : x)); const r = s.reader ? s.all(...v) : (s.run(...v), []); return { toArray: () => r }; } } as unknown as Sql;
  let t = T0;
  const mails: string[] = [], notices: string[] = [], tries: { subject: string; text: string }[] = [];
  let failing = false;
  const d = new PilotDesk(sql, { adminToken: "x".repeat(40), now: () => new Date(t), log: () => {}, confirm: async (to) => { mails.push(to); return { ok: true, error: null } as never; }, notify: async (n) => { tries.push(n); if (failing) throw new Error("the channel is down"); notices.push(n.id); return [{ ok: true }] as never; } });
  let n = 0;
  const send = async (ip: string, o: { invoice?: boolean; network?: string } = {}) => {
    n++;
    const r = await d.fetch(new Request(BASE + PILOT_REQUEST_PATH, { method: "POST", headers: { origin: BASE, "content-type": "application/json", "cf-connecting-ip": ip, ...(o.network ? { "x-purser-network": o.network } : {}) }, body: JSON.stringify({ name: "Ada Jansen", email: `a${n}@example.com`, ...(o.invoice ? { invoice: { name: "a.pdf", data: PDF } } : {}) }) }));
    return { status: r.status, text: await r.text() };
  };
  const stored = () => (db.prepare("SELECT COUNT(*) AS n FROM pilot_requests").get() as { n: number }).n;
  const files = () => (db.prepare("SELECT COUNT(*) AS n FROM pilot_files").get() as { n: number }).n;
  /** Sends from one source until `rounds` windows passed, RATE_MAX a window. */
  const flood = async (ip: (i: number) => string, rounds: number, o: { invoice?: boolean } = {}) => {
    for (let i = 0; i < rounds; i++) { for (let k = 0; k < RATE_MAX; k++) await send(ip(i), o); t += RATE_WINDOW_MS + 1; }
  };
  return { send, stored, files, flood, mails, notices, tries, channelDown: (on: boolean) => { failing = on; }, later: (ms: number) => { t += ms; } };
}

describe("one sender cannot fill the pilot form's day", () => {
  it("one address keeps to its share of the day, and a real visitor after the flood is stored and answered", async () => {
    const w = world();
    await w.flood(() => "203.0.113.9", 46);
    expect(w.stored()).toBe(ADDRESS_DAY);
    expect(await w.send("203.0.113.9")).toMatchObject({ status: 429, text: expect.stringMatching(/e-mail us/) });
    expect((await w.send("198.51.100.2")).status).toBe(201);
    expect(w.mails).toHaveLength(ADDRESS_DAY + 1);
    // A day later the address may again.
    w.later(86_400_000);
    expect((await w.send("203.0.113.9")).status).toBe(201);
  });

  it("nor its sample invoices: another visitor's PDF still has a place, and the address's own request without one", async () => {
    const w = world();
    await w.flood(() => "203.0.113.9", 1, { invoice: true });
    expect(w.files()).toBe(ADDRESS_FILES_DAY);
    expect(ADDRESS_FILES_DAY * 3).toBeLessThan(INVOICE_DAY_CAP);
    w.later(RATE_WINDOW_MS + 1);
    expect(await w.send("203.0.113.9", { invoice: true })).toMatchObject({ status: 429, text: expect.stringMatching(/without the PDF/) });
    expect((await w.send("203.0.113.9")).status).toBe(201);
    expect((await w.send("198.51.100.1", { invoice: true })).status).toBe(201);
  });

  it("an IPv6 /48 is one network: a new /64 for every window does not get round it", async () => {
    const w = world();
    await w.flood((i) => `2001:db8:7:${i.toString(16)}::1`, 20);
    expect(w.stored()).toBe(NETWORK_DAY);
    expect((await w.send("2001:db8:7:ffff::1")).status).toBe(429);
    expect((await w.send("2001:db8:8::1")).status).toBe(201);
  });

  it("in front of the desk the Worker gives keys in place of addresses: the /48 has its own, and a visitor cannot name one", async () => {
    const secret = "relay-secret", now = T0;
    const a = await networkKey("2001:db8:7:1::1", secret, now), b = await networkKey("2001:db8:7:2::9", secret, now);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(b).toBe(a);
    expect(await networkKey("2001:db8:8:1::1", secret, now)).not.toBe(a);
    expect(await networkKey("203.0.113.9", secret, now)).toBeNull();
    const forged = new Request(BASE, { headers: { "x-purser-network": "mine", "cf-connecting-ip": "203.0.113.9" } });
    expect(withAddressKey(forged, "k", null).headers.get("x-purser-network")).toBeNull();
    expect(withAddressKey(forged, "k", a).headers.get("x-purser-network")).toBe(a);
    const w = world();
    for (let i = 0; w.stored() < NETWORK_DAY; i++) await w.send(await addressKey(`2001:db8:7:${i.toString(16)}::1`, secret, now), { network: a! });
    expect((await w.send(await addressKey("2001:db8:7:ffff::1", secret, now), { network: a! })).status).toBe(429);
  });
});

describe("past the day's number", () => {
  it("the owner gets one notice that the day is full, with nobody's data in it; the next day one again, and a notice that failed is tried again after ten minutes", async () => {
    const w = world();
    const fill = async (net: number) => { for (let i = 0; i < DAY_CAP; i++) expect((await w.send(`203.${net}.${i >> 8}.${i & 255}`)).status).toBe(201); };
    await fill(0);
    const [before, tried] = [w.notices.length, w.tries.length];
    w.channelDown(true);
    // Two at the same moment: one try, which fails; ten minutes later one that goes, and that is all.
    const said = await Promise.all([w.send("198.51.100.2"), w.send("198.51.100.3")]);
    expect([w.notices.length, w.tries.length]).toEqual([before, tried + 1]);
    w.channelDown(false);
    w.later(RATE_WINDOW_MS + 1);
    await w.send("198.51.100.4");
    await w.send("198.51.100.5");
    expect(w.notices.slice(before)).toHaveLength(1);
    expect(w.tries.at(-1)).toMatchObject({ subject: `Pilot form: more than ${DAY_CAP} requests in a day`, text: expect.stringMatching(/no confirmation e-mail[\s\S]*\/platform\?tab=asks/) });
    expect(JSON.stringify(w.tries.at(-1))).not.toMatch(/PR-|@|198\.51/);
    // What the visitor reads promises a reply, not a mail that is not sent.
    for (const a of said) { expect(a.status).toBe(201); expect(a.text).toMatch(/reply within/); expect(a.text).not.toMatch(/confirmation|sent you|your inbox/i); }
    w.later(86_400_001);
    await fill(1);
    const next = w.notices.length;
    await w.send("198.51.100.6");
    await w.send("198.51.100.7");
    expect(w.notices.length).toBe(next + 1);
  });

  it("a real request is stored, without its own mail or notice, and a PDF is refused in words; at the ceiling nothing more is stored", async () => {
    const w = world();
    for (let i = 0; i < DAY_CAP; i++) expect((await w.send(`203.0.${i >> 8}.${i & 255}`)).status).toBe(201);
    const [mails, notices] = [w.mails.length, w.notices.length];
    expect((await w.send("198.51.100.2")).status).toBe(201);
    expect(await w.send("198.51.100.3", { invoice: true })).toMatchObject({ status: 429, text: expect.stringMatching(/without the PDF/) });
    expect([w.mails.length, w.notices.length]).toEqual([mails, notices + 1]);
    for (let i = 0; w.stored() < DAY_CEILING; i++) await w.send(`100.64.${i >> 8}.${i & 255}`);
    expect(await w.send("198.51.100.4")).toMatchObject({ status: 503, text: expect.stringMatching(/e-mail us/) });
    expect(w.stored()).toBe(DAY_CEILING);
  });
});
