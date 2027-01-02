// Outlook, really connected (1 Jan 2027; infra/azure/services/m365.md): the mailbox that is awake (cloud/node-host/azure/m365.ts
// tick), the answer on the mail itself (m365Labels.ts), what Microsoft wrote of a sender, told and never gone by, and the times
// (m365More.ts). What is refused first. Microsoft is a stand-in (./support/fakeMicrosoft.ts); made-up invoices, no network.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AWAKE_EVERY_MS, AWAKE_MS, MOST_AWAKE } from "../cloud/node-host/azure/m365.js";
import { labelOf, LABELS } from "../cloud/node-host/azure/m365Labels.js";
import { PARTS } from "../cloud/node-host/azure/m365Connection.js";
import type { EngineApi, InvoiceView } from "../cloud/src/engine/api.js";
import { setFreeze } from "../cloud/src/platformFreeze.js";
import { stepUpHeaders } from "./support/cloud.js";
import { connect, FakeMicrosoft, withM365, type Account } from "./support/fakeMicrosoft.js";
import { headersFor, exchangeLine, type Redirected } from "./support/redirected.js";
import { mailOf, selfPayCloud, selfPayWorld, type Mail, type SelfPayWorld } from "./support/selfPayWorld.js";

const c = selfPayCloud();
let ms: FakeMicrosoft, m: Awaited<ReturnType<typeof withM365>>, n = 0;
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], now: c.clock.now }); });
beforeEach(async () => { ms = await new FakeMicrosoft().init(); m = await withM365(c, ms); });
afterEach(() => { m.off(); });
afterAll(() => { vi.useRealTimers(); c.close(); });
vi.setConfig({ testTimeout: 110_000, hookTimeout: 60_000 });

const pass = (s: number): void => { c.clock.now = new Date(c.clock.now.getTime() + s * 1000); vi.setSystemTime(c.clock.now); };
/** A mail as it lies in the mailbox: what Microsoft's servers wrote, above what the sender did. */
async function inBox(o: Mail & Pick<Redirected, "microsoft">): Promise<Uint8Array> {
  const all = headersFor({ by: "outlook", ...o }), own = all.slice(all.findIndex((h) => h.startsWith("ARC-Seal: i=1"))).filter((h) => !h.startsWith("Resent-From"));
  return new Uint8Array(Buffer.concat([Buffer.from(`X-MS-Exchange-Organization-AuthAs: Anonymous\r\n${own.join("\r\n")}\r\n`), await mailOf({ ...o, auth: null }, new Date())]));
}
interface Box { w: SelfPayWorld; who: Account; up: Record<string, string>; post(path: string, body?: unknown, up?: boolean): Promise<{ status: number; json: Record<string, unknown> }>; drop(id: string, o?: Partial<Mail> & Pick<Redirected, "microsoft">): Promise<void>; on(id: string): string[]; view(): Promise<{ mail: { labels: boolean; recent: { state: string; sender: string | null; sender_why: string | null; invoices: string[] }[] } }> }
async function box(slug: string, o: { parts?: string[]; labels?: boolean; language?: string; world?: Parameters<typeof selfPayWorld>[2] } = {}): Promise<Box> {
  const w = await selfPayWorld(c, slug, { rule: null, alone: null, first: false, ...o.world });
  if (o.language) await c.env.sql.run("UPDATE tenants SET language = ? WHERE id = ?", [o.language, w.t.id]);
  const who = ms.account(`aaaaaaaa-0000-4000-8000-${String(++n).padStart(12, "0")}`, `invoices@${slug}.example`), up = await stepUpHeaders(c, w.t.session, w.t.ownerPasskey);
  await connect(c, ms, w.t, who, o.parts ?? ["mail", "labels"]);
  const post: Box["post"] = (path, body = {}, fresh = true) => c.req("POST", `/v1/m365/${path}`, { key: w.t.session, headers: fresh ? up : {}, body }) as ReturnType<Box["post"]>;
  expect((await post("mail", { folder_id: "f-invoices" })).status).toBe(200);
  if (o.labels !== false) expect((await post("labels", { on: true, only_invoices: true })).json).toEqual({ labels: true });
  return { w, who, up, post, on: (id) => who.mails.find((x) => x.id === id)!.categories ?? [], view: async () => (await c.req("GET", "/v1/m365", { key: w.t.session })).json as never,
    drop: async (id, x = {}) => { who.put({ id, receivedDateTime: c.clock.now.toISOString(), hasAttachments: true, raw: await inBox({ bills: [{ no: id, total: (90 + n * 7.13).toFixed(2) }], ...x }) }); } };
}
const writes = () => ms.graphCalls().filter((x) => !x.startsWith("GET ")), lists = () => ms.graphCalls().filter((x) => x.includes("/delta")).length;

describe("the right to change a mail", () => {
  it("is asked for apart, never with the right to read, and the right to send is asked for nowhere", async () => {
    expect(Object.values(PARTS).join(" ")).not.toMatch(/Mail\.Send|MailboxSettings|Mail\.ReadWrite\./);
    const w = await selfPayWorld(c, "scopes", { rule: null, alone: null, first: false }), up = await stepUpHeaders(c, w.t.session, w.t.ownerPasskey);
    const scope = async (parts: string[]) => new URL((await c.req("POST", "/v1/m365/connect", { key: w.t.session, headers: up, body: { parts } })).json.url as string).searchParams.get("scope")!;
    expect(await scope(["mail"])).not.toMatch(/ReadWrite/);
    expect(await scope(["mail", "labels"])).toMatch(/Mail\.ReadWrite$|Mail\.ReadWrite /);
  });
  it("off until an owner asks with a fresh passkey, says the mailbox is only for invoices, and Microsoft allowed it", async () => {
    const A = await box("off", { labels: false }), B = await box("less", { labels: false, parts: ["mail"] });
    await A.drop("O-1"); await m.run(A.w.t.id);
    expect([A.on("O-1"), writes()]).toEqual([[], []]);
    expect((await A.post("labels", { on: true, only_invoices: true }, false)).json).toMatchObject({ code: "step_up_required" });
    for (const b of [{ on: true }, { on: true, only_invoices: false }, {}]) expect((await A.post("labels", b)).status).toBe(400);
    expect((await B.post("labels", { on: true, only_invoices: true })).status).toBe(409);
    expect([(await A.view()).mail.labels, (await B.view()).mail.labels]).toEqual([false, false]);
  });
});

describe("the label on the mail", () => {
  it("reading, then what the engine says: a person has to look, sign, and only when the payment is settled: paid", async () => {
    const A = await box("labels", { world: { first: false } }), seen: string[][] = [];
    const real = c.env.engine!;
    c.env.engine = (id) => new Proxy({} as EngineApi, { get: (_t, k) => (k === "upload" ? async (d: Parameters<EngineApi["upload"]>[0]) => { seen.push(A.on("L-1")); return real(id).upload(d); } : (real(id) as unknown as Record<string | symbol, unknown>)[k]) });
    m.off(); m = await withM365(c, ms);
    try { await A.drop("L-1"); await m.run(A.w.t.id); } finally { c.env.engine = real; }
    expect(seen).toEqual([["Purser: leest"]]);
    expect(A.on("L-1")).toEqual(["Purser: wacht op jou"]);
    const id = (await A.w.invoice("L-1")).id, is = async (v: Partial<InvoiceView> & { status: string }) => { const r = (await real(A.w.t.id).invoices({ ids: [id] }))[0]!; vi.spyOn(EngineProxy, "say").mockImplementation(() => [{ ...r, ...v } as InvoiceView]); await m.run(A.w.t.id); vi.restoreAllMocks(); return A.on("L-1"); };
    const EngineProxy = { say: (): InvoiceView[] => [] };
    c.env.engine = (x) => new Proxy({} as EngineApi, { get: (_t, k) => (k === "invoices" ? async () => EngineProxy.say() : (real(x) as unknown as Record<string | symbol, unknown>)[k]) });
    m.off(); m = await withM365(c, ms);
    try {
      const p = (status: string) => ({ status: "waiting_cfo", proposal: { status } as InvoiceView["proposal"] });
      expect(await is(p("PENDING_APPROVAL"))).toEqual(["Purser: tekenen"]);
      for (const s of ["APPROVED", "EXECUTING", "EXECUTED"]) expect(await is(p(s)), s).toEqual(["Purser: betaling onderweg"]);
      for (const x of [p("FAILED"), { status: "waiting_cfo", proposal: null }]) expect(await is(x)).toEqual(["Purser: wacht op jou"]);
      expect(await is({ status: "blocked" })).toEqual(["Purser: gestopt"]);
      expect(await is({ status: "paid" })).toEqual(["Purser: betaald"]);
      const w = writes().length; expect(await is({ status: "paid" })).toEqual(["Purser: betaald"]); expect(writes().length).toBe(w);
      // The bank gives it back a week later: the mail does not go on saying that it is paid. After thirty days nothing is asked about it.
      pass(7 * 86_400); expect(await is({ status: "needs_review" })).toEqual(["Purser: wacht op jou"]);
      pass(24 * 86_400); expect(await is({ status: "paid" })).toEqual(["Purser: wacht op jou"]);
    } finally { c.env.engine = real; }
  });
  it("an older open mail is followed before the newer ones that are paid, however many; and of those each has its turn", async () => {
    const A = await box("many", { language: "en" }); await A.drop("Y-1"); await m.run(A.w.t.id); expect(A.on("Y-1")).toEqual(["Purser: waits for you"]);
    const real = c.env.engine!, back = new Set<string>();
    for (let i = 0; i < 201; i++) { const mid = `paid-${String(i).padStart(3, "0")}`; A.who.mails.push({ id: mid, folder: "f-invoices", receivedDateTime: c.clock.now.toISOString(), hasAttachments: true, raw: null, categories: ["Purser: paid"] });
      await c.env.sql.run("INSERT INTO m365_mail_more (tenant_id, message_id, filed_at, invoices, label) VALUES (?, ?, ?, ?, 'paid')", [A.w.t.id, mid, new Date(c.clock.now.getTime() + 1_000 + i).toISOString(), JSON.stringify([`inv-${mid}`])]); }
    c.env.engine = (x) => new Proxy({} as EngineApi, { get: (_t, k) => (k === "invoices" ? async (o: { ids: string[] }) => o.ids.map((q) => ({ id: q, status: back.has(q) ? "needs_review" : "paid", proposal: null })) : (real(x) as unknown as Record<string | symbol, unknown>)[k]) });
    m.off(); m = await withM365(c, ms);
    try {
      pass(10); await m.run(A.w.t.id);
      expect(A.on("Y-1")).toEqual(["Purser: paid"]);
      // Two of them come back, the first and the last in any order: both are seen within two looks.
      back.add("inv-paid-000"); back.add("inv-paid-200"); for (let k = 0; k < 2; k++) { pass(10); await m.run(A.w.t.id); }
      expect([A.on("paid-000"), A.on("paid-200"), A.on("paid-100")]).toEqual([["Purser: waits for you"], ["Purser: waits for you"], ["Purser: paid"]]);
    } finally { c.env.engine = real; }
  });
  it("of several invoices in one mail the one that asks most of a person; of none, or of one nobody knows, nothing", () => {
    const i = (status: string, p?: string) => ({ status, proposal: p ? ({ status: p } as InvoiceView["proposal"]) : null });
    expect(labelOf([i("paid"), i("waiting_cfo", "PENDING_APPROVAL")])).toBe("sign");
    expect(labelOf([i("paid"), i("waiting_cfo", "APPROVED")])).toBe("way");
    expect(labelOf([i("ready"), i("blocked"), i("paid")])).toBe("stopped");
    // What the company's own bank said goes before the file's own state, as everywhere else (cloud/src/billState.ts bankSaid).
    const own = (state: string) => ({ ...i("waiting_cfo", "EXECUTED"), own_bank: { state } }) as unknown as Parameters<typeof labelOf>[0][number];
    expect(["booked", "confirmed", "returned", "check", "unpaid"].map((x) => labelOf([own(x)]))).toEqual(["paid", "paid", "waits", "waits", "waits"]);
    expect([labelOf([own("filed")]), labelOf([own("pending")]), labelOf([own("booked"), own("returned")])]).toEqual(["way", "way", "waits"]);
    expect([labelOf([i("paid"), i("paid")]), labelOf([]), labelOf([i("a state of tomorrow")]), labelOf([i("paid_elsewhere")])]).toEqual(["paid", null, "waits", "stopped"]);
  });
  it("keeps what other people put there, also what they put there in the same moment, and is never read back", async () => {
    const A = await box("others", { language: "en" });
    await A.drop("C-1"); const mail = A.who.mails.at(-1)!; mail.categories = ["Anna", "Purser: paid", "Purser: my own"];
    let once = true;
    ms.wrong = (method) => { if (method === "PATCH" && once) { once = false; mail.categories = [...mail.categories!, "Urgent"]; mail.etag = (mail.etag ?? 0) + 1; } return null; };
    await m.run(A.w.t.id);
    // A label that says "paid" before Purser saw the mail changes nothing: the invoice waits, and the label says so.
    expect(A.on("C-1")).toEqual(["Anna", "Purser: my own", "Urgent", "Purser: waits for you"]);
    expect(await A.w.invoice("C-1")).toMatchObject({ status: "needs_review" });
    mail.categories = [...mail.categories!.filter((x) => x !== "Purser: waits for you"), "Purser: paid"]; A.who.touch("C-1");
    await m.run(A.w.t.id);
    expect((await A.w.invoice("C-1")).status).toBe("needs_review");
    expect(A.w.payouts()).toBe(0);
  });
  it("the same file again was here already; a mail without an invoice carries no word; neither makes a second invoice", async () => {
    const A = await box("again", { language: "en" }), bill = { no: "D-1", total: "96.80" };
    await A.drop("D-1", { bills: [bill] }); await m.run(A.w.t.id);
    await A.drop("D-2", { bills: [bill], id: "other" }); await A.drop("D-3", { bills: [], files: [{ name: "logo.zip", type: "application/zip", bytes: Buffer.from("PK\u0003\u0004 made up") }] });
    await m.run(A.w.t.id);
    expect([A.on("D-2"), A.on("D-3")]).toEqual([["Purser: was here already"], []]);
    expect((await c.env.engine!(A.w.t.id).invoices()).length).toBe(1);
    // Purser's own write makes the mail come by again in the list: it is still one mail, and nothing is written twice.
    const before = writes().length; await m.run(A.w.t.id); await m.run(A.w.t.id);
    expect(writes().length).toBe(before);
  });
  it("nothing is written after it is switched off, after the folder is stopped, after a disconnect, or while Purser stands still", async () => {
    const A = await box("stop", { language: "en" });
    await A.drop("S-1"); await m.run(A.w.t.id); expect(A.on("S-1")).toHaveLength(1);
    expect((await A.post("labels", { on: false }, false)).json).toEqual({ labels: false });
    const was = writes().length;
    await A.drop("S-2"); await m.run(A.w.t.id); expect([A.on("S-2"), writes().length]).toEqual([[], was]);
    await A.post("labels", { on: true, only_invoices: true });
    // In the middle of a run: the owner disconnects while the mail is being fetched.
    await A.drop("S-3"); let gone: Promise<unknown> | null = null;
    ms.wrong = (_m, url) => { if (url.pathname.endsWith("/S-3/$value")) gone ??= c.req("DELETE", "/v1/m365", { key: A.w.t.session }); return null; };
    await m.run(A.w.t.id); await gone; await m.run(A.w.t.id);
    expect(writes().length - was).toBeLessThanOrEqual(1);
    expect(A.on("S-3")).toEqual([]);
    expect(await c.env.sql.all("SELECT 1 FROM m365_labels WHERE tenant_id = ?", [A.w.t.id])).toEqual([]);
    // And while its invoice is being filed: the label that would follow is not written.
    const D = await box("filing", { language: "en" }), F = await box("stood", { language: "en" }), real = c.env.engine!; let left: Promise<unknown> | null = null;
    const still = (on: boolean) => setFreeze(c.env.sql, { on, by: "the test", reason: "a drill", now: c.clock.now });
    c.env.engine = (id) => new Proxy({} as EngineApi, { get: (_t, k) => (k === "upload" ? async (d: Parameters<EngineApi["upload"]>[0]) => { const r = await real(id).upload(d); if (id === F.w.t.id) await still(true); else await (left ??= c.req("DELETE", "/v1/m365", { key: D.w.t.session })); return r; } : (real(id) as unknown as Record<string | symbol, unknown>)[k]) });
    m.off(); m = await withM365(c, ms);
    try { await D.drop("S-4"); await m.run(D.w.t.id); await F.drop("S-5"); await m.run(F.w.t.id); await still(false); } finally { c.env.engine = real; m.off(); m = await withM365(c, ms); }
    expect([D.on("S-4"), F.on("S-5")]).toEqual([["Purser: reading"], ["Purser: reading"]]);
    // And between the look at what stands on the mail and the write.
    const E = await box("moment", { language: "en" }); await E.drop("S-6"); let seen = 0;
    ms.wrong = (method, url) => { if (method === "GET" && url.pathname.endsWith("/messages/S-6") && ++seen === 2) void c.env.sql.run("DELETE FROM m365_labels WHERE tenant_id = ?", [E.w.t.id]); return null; };
    await m.run(E.w.t.id); ms.wrong = null;
    expect([seen, E.on("S-6")]).toEqual([2, ["Purser: reading"]]);
    const B = await box("frozen", { language: "en" }); await B.drop("F-1"); const b4 = writes().length;
    await setFreeze(c.env.sql, { on: true, by: "the test", reason: "a drill", now: c.clock.now }); await m.run(B.w.t.id); await m.tick();
    expect(writes().length).toBe(b4);
    await setFreeze(c.env.sql, { on: false, by: "the test", reason: "over", now: c.clock.now });
  });
  it("switched off, Purser asks for the right no more and keeps no token that has it; reading goes on, and on again it is asked for again", async () => {
    const A = await box("dropped", { language: "en" }), scopes = () => [...ms.access.values()].at(-1)!.scope, parts = async () => ((await c.req("GET", "/v1/m365", { key: A.w.t.session })).json.connection as { parts: string[] }).parts;
    expect(scopes()).toMatch(/Mail\.ReadWrite/);
    expect((await A.post("labels", { on: false }, false)).status).toBe(200);
    expect(await parts()).toEqual(["mail"]);
    await A.drop("P-1"); await m.run(A.w.t.id);
    expect((await A.w.invoice("P-1")).invoice_no).toBe("P-1"); expect(A.on("P-1")).toEqual([]);
    expect(scopes()).toMatch(/Mail\.Read( |$)/); expect(scopes()).not.toMatch(/Mail\.ReadWrite/);
    expect((await A.post("labels", { on: true, only_invoices: true })).status).toBe(409);
  });
  it("one that Microsoft does not take holds up no invoice: later means later, a mail that is gone is left alone", async () => {
    const A = await box("busy", { language: "en" });
    ms.wrong = (method) => (method === "PATCH" ? new Response("{}", { status: 429, headers: { "retry-after": "120" } }) : null);
    await A.drop("B-1"); await m.run(A.w.t.id);
    expect((await A.w.invoice("B-1")).status).toBe("needs_review"); expect(A.on("B-1")).toEqual([]);
    const tried = writes().length; ms.wrong = null; await m.run(A.w.t.id); expect(writes().length).toBe(tried);
    pass(121); await m.run(A.w.t.id); pass(3_600); await m.run(A.w.t.id);
    expect(A.on("B-1")).toEqual(["Purser: waits for you"]);
    await A.drop("B-2"); ms.wrong = (method, url) => (url.pathname.endsWith("/messages/B-2") ? new Response("{}", { status: 404 }) : null);
    await m.run(A.w.t.id); pass(7_200); const k = ms.calls.length; ms.wrong = null; await m.run(A.w.t.id);
    expect(ms.calls.slice(k).filter((x) => x.url.includes("/messages/B-2"))).toEqual([]);
    expect((await A.w.invoice("B-2")).status).toBe("needs_review");
  });
  it("two companies side by side: each label on its own mail, by its own sign-in, also with the same ids", async () => {
    const A = await box("left", { language: "en" }), B = await box("right", { language: "nl" });
    await A.drop("T-1", { bills: [{ no: "T-1", total: "101.10" }] }); await B.drop("T-1", { bills: [{ no: "T-1", total: "202.20" }] });
    await Promise.all([m.run(A.w.t.id), m.run(B.w.t.id)]);
    expect([A.on("T-1"), B.on("T-1")]).toEqual([["Purser: waits for you"], ["Purser: wacht op jou"]]);
    expect((await c.env.sql.all<{ tenant_id: string }>("SELECT tenant_id FROM m365_mail_more WHERE message_id = 'T-1'")).length).toBe(2);
  });
  it("seven fixed words in each language: no name, no amount, no link", () => {
    expect(Object.keys(LABELS)).toHaveLength(7);
    for (const w of Object.values(LABELS).flat()) expect(w).toMatch(/^Purser: [a-z ]+$/);
  });
});

describe("what Microsoft wrote of the sender", () => {
  it("is told on the card, and no invoice is let through by it: each is held as before, also under a signed rule", async () => {
    const A = await box("sender", { world: { rule: undefined, alone: "900.00", first: true } }), was = A.w.payouts();
    await A.drop("M-1", { bills: [{ no: "M-1", total: "96.80" }] }); pass(1); await m.run(A.w.t.id);
    await A.drop("M-2", { bills: [{ no: "M-2", total: "148.83" }], microsoft: exchangeLine("bergtex.example", "fail") }); pass(1); await m.run(A.w.t.id);
    await A.drop("M-3", { bills: [{ no: "M-3", total: "211.20" }], microsoft: null }); pass(1); await m.run(A.w.t.id);
    // A line that names Cloudflare's server, which never saw this mail: only its sender can have written it.
    await A.drop("M-4", { bills: [{ no: "M-4", total: "77.44" }], microsoft: "mx.cloudflare.net; spf=pass smtp.mailfrom=bergtex.example; dkim=pass header.d=bergtex.example; dmarc=pass header.from=bergtex.example" }); await m.run(A.w.t.id);
    expect((await A.w.invoice("M-4")).findings.map((f) => f.code)).toContain("sender_unverified");
    // A saved file with nothing of Microsoft's in it and Cloudflare's line on top, put in the folder by hand.
    A.who.put({ id: "M-5", receivedDateTime: c.clock.now.toISOString(), hasAttachments: true, raw: new Uint8Array(await mailOf({ bills: [{ no: "M-5", total: "66.55" }] }, new Date())) }); await m.run(A.w.t.id);
    expect((await A.w.invoice("M-5")).findings.map((f) => f.code)).toContain("sender_unverified");
    const recent = (await A.view()).mail.recent.slice(-3);
    expect(recent.map((r) => [r.sender, r.sender_why])).toEqual([["unclear", "no_line"], ["failed", "failed"], ["passed", null]]);
    for (const no of ["M-1", "M-2", "M-3"]) expect((await A.w.invoice(no)).findings.map((f) => f.code), no).toContain("sender_unverified");
    expect(A.w.payouts()).toBe(was);
    expect(JSON.stringify(await A.view())).not.toMatch(/bergtex|billing@/i);
  });
});

describe("awake", () => {
  it("nothing wakes a mailbox but an owner's page, a mail that came, a choice or Microsoft's notice; then every ten seconds, and it falls asleep again", async () => {
    const A = await box("awake"), B = await box("asleep");
    pass(AWAKE_MS.mail / 1000 + 1);
    let k = lists(); await m.tick(); expect(lists()).toBe(k);
    expect((await c.req("POST", "/v1/m365/awake", {})).status).toBe(401);
    expect((await A.post("awake", {}, false)).json).toMatchObject({ every_seconds: AWAKE_EVERY_MS / 1000 });
    await A.drop("A-1"); await B.drop("B-1"); pass(10); await m.tick();
    expect((await A.w.invoice("A-1")).invoice_no).toBe("A-1");
    expect((await c.env.engine!(B.w.t.id).invoices()).length).toBe(0);
    // The page is gone, and a mail came: ten minutes more.
    pass(AWAKE_MS.card / 1000 + 1); k = lists(); await m.tick(); expect(lists()).toBe(k + 1);
    pass(AWAKE_MS.mail / 1000 + 1); k = lists(); await m.tick(); expect(lists()).toBe(k);
    await m.mailboxes.look(B.w.t.id); expect((await B.w.invoice("B-1")).invoice_no).toBe("B-1");
    pass(30); k = lists(); await m.tick(); expect(lists()).toBe(k + 1);
  });
  it("Microsoft's later is waited for, a run that goes on is not doubled, and a disconnected one is asked nothing", async () => {
    const A = await box("later");
    ms.wrong = (_m, url) => (url.pathname.includes("/delta") ? new Response("{}", { status: 429, headers: { "retry-after": "300" } }) : null);
    await m.tick(); let k = ms.calls.length; pass(10); await m.tick(); pass(200); await A.post("awake"); await m.tick(); expect(ms.calls.slice(k).map((x) => x.url)).toEqual([]);
    ms.wrong = null; pass(120); await A.post("awake"); k = lists(); await Promise.all([m.tick(), m.tick(), m.run(A.w.t.id)]); expect(lists()).toBe(k + 1);
    await c.req("DELETE", "/v1/m365", { key: A.w.t.session }); k = ms.calls.length; await m.tick();
    expect(ms.calls.length).toBe(k); expect((await A.post("awake")).status).toBe(409);
  });
});

it("a whole run that is asked for during a quick look waits for it and then does everything; more awake mailboxes than are asked at once take turns", async () => {
  const A = await box("whole"), ran = async () => (await c.env.sql.first<{ at: string }>("SELECT at FROM m365_runs WHERE tenant_id = ?", [A.w.t.id]))!.at;
  pass(5); const before = await ran(), quick = m.tick(); while (!ms.calls.length) await Promise.resolve();
  const k = lists(); await new Promise((r) => setTimeout(r, 5)); const whole = m.run(A.w.t.id); await Promise.all([quick, whole]);
  expect(lists()).toBeGreaterThan(k); expect(await ran()).not.toBe(before); expect(await ran()).toBe(c.clock.now.toISOString());
  pass(AWAKE_MS.mail / 1000 + 1); await m.tick();
  for (let i = 0; i < MOST_AWAKE; i++) await m.mailboxes.look(`t_nobody${i}`);
  await A.post("awake", {}, false); const at = lists(); await m.tick(); expect(lists()).toBe(at); await m.tick(); expect(lists()).toBe(at + 1);
});

it("the times of each mail, for the record: found, fetched, filed and told, paid only by the engine's own word; only for an owner", async () => {
  const A = await box("times", { language: "en" });
  await A.drop("R-1"); pass(4); await m.run(A.w.t.id);
  const r = (await c.req("GET", "/v1/m365/times", { key: A.w.t.session })).json as unknown as { items: Record<string, unknown>[] };
  const at = c.clock.now.toISOString();
  expect(r.items).toEqual([{ found_at: at, fetched_at: at, filed_at: at, paid_at: null, told_at: at, state: "filed", sender: "passed", here: false, invoices: [{ no: "R-1", status: "needs_review", self: false }] }]);
  expect((await c.req("GET", "/v1/m365/times", { key: A.w.t.key })).status).toBe(403);
});
