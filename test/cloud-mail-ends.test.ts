// E-mail that is no bookkeeping goes (24 Dec 2026, GDPR Art. 5(1)(e); cloud/src/mailEnds.ts): the stored message of a
// mail a person called "not an invoice" is deleted 30 days later. The refusals first: what is never deleted.
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAIL_KEEP_DAYS, mailEndsOf, runMailEnds } from "../cloud/src/mailEnds.js";
import { fileMail } from "../cloud/src/edge/inbox.js";
import type { EngineApi } from "../cloud/src/engine/api.js";
import type { Blobs } from "../cloud/src/store.js";
import { retention } from "../cloud/src/yourData.js";
import { EN } from "./fakes/apInvoices.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";
import { ADMIN_TOKEN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant, B: TestTenant;
const RAW = new TextEncoder().encode("From: a@b.example\r\nSubject: a private word\r\n\r\nhello");
const day = (n: number) => new Date(Date.UTC(2026, 11, 1 + n, 6)); // n days after 1 December
const SAID = day(0).toISOString();
// The columns of "E-mails that became no invoice" (cloud/migrations/0054, another branch): added here while they are not there.
const columns = async () => { for (const col of ["filed INTEGER", "left_json TEXT", "settled_at TEXT", "settled_by TEXT", "settled_as TEXT"]) await c.env.sql.run(`ALTER TABLE inbound_mail ADD COLUMN ${col}`).catch(() => undefined); };
type Mail = { filed?: number | null; as?: string | null; at?: string | null; status?: string; received?: string; note?: string; left?: string | null };
const put = async (t: TestTenant, id: string, m: Mail = {}, sha = id) => {
  const key = `t/${t.id}/mail/${sha}.eml`;
  await c.env.blobs.put(key, RAW, { kind: "email" });
  await c.env.sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status, note, filed, left_json, settled_at, settled_by, settled_as) VALUES (?, ?, ?, ?, 60, ?, ?, ?, ?, ?, ?, 'u_x', ?)",
    [t.id, id, key, sha, m.received ?? day(-1).toISOString(), m.status ?? "done", m.note ?? null, m.filed === undefined ? 0 : m.filed, m.left ?? null, m.at === undefined ? SAID : m.at, m.as === undefined ? "not_invoice" : m.as]);
  return key;
};
const there = async (key: string) => (await c.env.blobs.get(key)) !== null;
/** The company's engine, asked which of these mails a document came from (the real one in "asked of the engine itself"). */
let brought: Record<string, string[]>, asked: string[][];
const engine = (t: string) => ({ mailsWithDocument: async (ids: string[]) => { asked.push(ids); return ids.filter((x) => (brought[t] ?? []).includes(x)); } }) as unknown as EngineApi;
const run = (now: Date, blobs: Blobs = c.env.blobs, e: typeof engine | null = engine) => runMailEnds({ sql: c.env.sql, blobs, ...(e ? { engine: e } : {}) }, now);
const reminders = (t: TestTenant) => c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'mail.nobody_looked'", [t.id]);
beforeEach(async () => { brought = {}; asked = []; c = testCloud(); A = await c.tenant("mail-a"); B = await c.tenant("mail-b"); await columns(); });
afterEach(() => c.close());

describe("never deleted", () => {
  it("a mail with a filed invoice, one uploaded by hand, one still on its way, one from before the count, one nobody looked at", async () => {
    const keys = [
      await put(A, "m_filed", { filed: 1 }), await put(A, "m_uploaded", { as: "uploaded" }), await put(A, "m_queued", { status: "queued" }),
      await put(A, "m_old", { filed: null }), await put(A, "m_unseen", { at: null, as: null }),
    ];
    expect((await run(day(400))).deleted).toBe(0);
    for (const k of keys) expect(await there(k), k).toBe(true);
  });

  it("nothing of a company under a legal hold, and it goes once the hold is lifted", async () => {
    const key = await put(A, "m_1");
    expect((await c.req("POST", `/v1/admin/tenants/${A.id}/legal-hold`, { key: ADMIN_TOKEN, body: { reason: "Court order 2026/123: keep everything" } })).status).toBeLessThan(300);
    expect((await run(day(60))).deleted).toBe(0);
    expect(await there(key)).toBe(true);
    await c.env.sql.run("DELETE FROM legal_holds WHERE tenant_id = ?", [A.id]);
    expect((await run(day(61))).deleted).toBe(1);
  });

  it("another company's mail with the same bytes", async () => {
    const a = await put(A, "m_same", {}, "samebytes"), b = await put(B, "m_same", { filed: 1 }, "samebytes");
    await run(day(31));
    expect([await there(a), await there(b)]).toEqual([false, true]);
  });

  it("a day too early", async () => {
    const key = await put(A, "m_1");
    await run(day(MAIL_KEEP_DAYS - 1));
    expect(await there(key)).toBe(true);
  });
});

describe("deleted", () => {
  it("the message goes after 30 days; that it came, when, its size and its fingerprint stay", async () => {
    const key = await put(A, "m_1");
    expect(await run(day(MAIL_KEEP_DAYS))).toMatchObject({ deleted: 1, failed: 0 });
    expect(await there(key)).toBe(false);
    expect(await c.env.sql.first("SELECT id, sha256, size FROM inbound_mail WHERE tenant_id = ?", [A.id])).toEqual({ id: "m_1", sha256: "m_1", size: 60 });
    expect(await mailEndsOf(c.env.sql, A.id)).toEqual({ m_1: day(MAIL_KEEP_DAYS).toISOString() });
    expect(await mailEndsOf(c.env.sql, B.id)).toEqual({});
    expect((await run(day(MAIL_KEEP_DAYS + 1))).deleted).toBe(0);
  });

  it("a delete that failed is tried again and never called done, also when the store only said it worked", async () => {
    const key = await put(A, "m_1");
    const broken = { ...c.env.blobs, delete: async () => { throw new Error("store away"); } } as Blobs;
    expect(await run(day(31), broken)).toMatchObject({ deleted: 0, failed: 1 });
    const lying = { ...c.env.blobs, delete: async () => undefined } as Blobs;
    expect(await run(day(32), lying)).toMatchObject({ deleted: 0, failed: 1 });
    expect(await mailEndsOf(c.env.sql, A.id)).toEqual({});
    expect(await run(day(33))).toMatchObject({ deleted: 1, failed: 0 });
    expect(await there(key)).toBe(false);
  });
});

describe("a mail Purser refused", () => {
  it("goes 30 days after a person said it was no invoice, whether its files were counted or not", async () => {
    const keys = [await put(A, "m_r1", { status: "refused", filed: null }), await put(A, "m_r2", { status: "refused", filed: 0, note: "the monthly number of invoices is used" })];
    expect((await run(day(MAIL_KEEP_DAYS - 1))).deleted).toBe(0);
    expect(await run(day(MAIL_KEEP_DAYS))).toMatchObject({ deleted: 2, failed: 0 });
    for (const k of keys) expect(await there(k), k).toBe(false);
  });

  it("stays when something was filed from it, when it was brought in by hand, or when a reset of the test company set it aside", async () => {
    const keys = [
      await put(A, "m_r1", { status: "refused", filed: 1 }), await put(A, "m_r2", { status: "refused", filed: null, as: "uploaded" }),
      await put(A, "m_r3", { status: "refused", filed: null, note: "set aside by the sandbox reset; not filed" }), await put(A, "m_r4", { status: "refused", filed: null, at: null, as: null }),
    ];
    expect((await run(day(400))).deleted).toBe(0);
    for (const k of keys) expect(await there(k), k).toBe(true);
  });
});

describe("a mail Purser refused after an earlier try had filed something from it", () => {
  const GAVE_UP = "not filed after 5 attempts: this document is kept encrypted, and this deployment has no key for it";
  it("stays: the engine is asked, whatever the note says and whichever mail of the company it is", async () => {
    brought[A.id] = ["m_gave_up", "m_quota"];
    const kept = [await put(A, "m_gave_up", { status: "refused", filed: null, note: GAVE_UP }), await put(A, "m_quota", { status: "refused", filed: null, note: "invoice_quota: this company's 100 invoices are used" })];
    const goes = await put(A, "m_nothing", { status: "refused", filed: null, note: GAVE_UP }), other = await put(B, "m_gave_up", { status: "refused", filed: null, note: GAVE_UP });
    expect(await run(day(400))).toMatchObject({ deleted: 2, failed: 0 });
    for (const k of kept) expect(await there(k), k).toBe(true);
    expect([await there(goes), await there(other)]).toEqual([false, false]);
    // Not deleted, so never said to be.
    expect(Object.keys(await mailEndsOf(c.env.sql, A.id))).toEqual(["m_nothing"]);
  });

  it("stays when the engine does not answer, or when there is none to ask; the counted ones of that company still go", async () => {
    const key = await put(A, "m_gave_up", { status: "refused", filed: null, note: GAVE_UP }), counted = await put(A, "m_1");
    const away = () => ({ mailsWithDocument: () => Promise.reject(new Error("the engine is away")) }) as unknown as EngineApi;
    expect(await run(day(60), c.env.blobs, away)).toMatchObject({ deleted: 1, failed: 1 });
    expect([await there(key), await there(counted)]).toEqual([true, false]);
    expect((await run(day(61), c.env.blobs, null)).deleted).toBe(0);
    expect(await there(key)).toBe(true);
    expect((await run(day(62))).deleted).toBe(1);
  });

  it("the engine is not asked when no uncounted mail is due", async () => {
    await put(A, "m_1"); await put(A, "m_r", { status: "refused", filed: null });
    await run(day(10));
    expect(asked).toEqual([]);
  });

  it("asked of the engine itself: a mail whose invoice is in the books stays, one it filed nothing from goes", async () => {
    c.close(); c = testCloud({ engine: true }); A = await c.tenant("mail-e"); await columns();
    const has = `t/${A.id}/mail/m_has.eml`, not = await put(A, "m_not", { status: "refused", filed: null, note: GAVE_UP });
    await c.env.blobs.put(has, new Uint8Array(emlWith(await pdfOf(EN))), { kind: "email" });
    await c.env.sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status) VALUES (?, 'm_has', ?, 'x', 60, ?, 'queued')", [A.id, has, day(-1).toISOString()]);
    expect((await fileMail({ sql: c.env.sql, blobs: c.env.blobs, engine: c.env.engine! }, { tenant_id: A.id, mail_id: "m_has" }, 1)).outcome).toBe("filed");
    await c.env.sql.run("UPDATE inbound_mail SET status = 'refused', filed = NULL, note = ?, settled_as = 'not_invoice', settled_at = ? WHERE tenant_id = ? AND id = 'm_has'", [GAVE_UP, SAID, A.id]);
    expect(await run(day(400), c.env.blobs, c.env.engine!)).toMatchObject({ deleted: 1, failed: 0 });
    expect([await there(has), await there(not)]).toEqual([true, false]);
  });
});

describe("a mail nobody looked at", () => {
  it("is asked about once after 30 days, together, never the text of it; not one that was filed or set aside", async () => {
    await put(A, "m_1", { at: null, as: null }); await put(A, "m_2", { at: null, as: null, status: "refused", filed: null });
    await put(A, "m_3", { at: null, as: null, filed: 1 }); await put(A, "m_4", { at: null, as: null, status: "refused", note: "set aside by the sandbox reset; not filed" });
    expect((await run(day(20))).reminded).toBe(0);
    expect((await run(day(31))).reminded).toBe(1);
    expect((await run(day(32))).reminded).toBe(0);
    const r = await reminders(A);
    expect(r).toHaveLength(1);
    expect(JSON.parse(r[0]!.detail_json)).toMatchObject({ mails: "2" });
    expect(JSON.stringify(r)).not.toMatch(/private word|b\.example/);
    expect(await reminders(B)).toEqual([]);
  });
});

describe("one rule for refused e-mail", () => {
  it("no other job deletes an e-mail or its row: only this one, and the purge of a company that left", () => {
    const files = readdirSync("cloud/src", { recursive: true }) as string[];
    const deletes = files.filter((f) => f.endsWith(".ts") && /DELETE FROM inbound_mail|delete\("inbound_mail"/.test(readFileSync(`cloud/src/${f}`, "utf8")));
    expect(deletes).toEqual([]);
    const jobs = readFileSync("cloud/src/worker.ts", "utf8");
    expect(jobs).toContain("runMailEnds("); expect(jobs).not.toMatch(/RefusedMail/);
    const doc = readFileSync("docs/privacy/retention.md", "utf8") + readFileSync("docs/privacy/data-inventory.md", "utf8");
    expect(doc).not.toMatch(/a refused one 30 days after it came in|mailSweep/);
  });
});

describe("before the console can say what a mail was", () => {
  it("nothing is deleted and nobody is asked: without those columns the job does nothing", async () => {
    const d = testCloud();
    try {
      await d.tenant("mail-c");
      const has = await d.env.sql.all<{ name: string }>("SELECT name FROM pragma_table_info('inbound_mail') WHERE name = 'settled_as'", []);
      if (!has.length) expect(await runMailEnds({ sql: d.env.sql, blobs: d.env.blobs }, day(90))).toEqual({ deleted: 0, failed: 0, reminded: 0 });
    } finally { d.close(); }
  });

  it("Records says it only where a person can give that answer: without the columns the row is left out", async () => {
    const has = async (x: TestCloud, t: TestTenant) => JSON.stringify(((await x.req("GET", "/v1/records/data", { key: t.session })).json as { retention: unknown }).retention).includes("someone said so");
    expect(await has(c, A)).toBe(true);
    const d = testCloud();
    try {
      const t = await d.tenant("mail-d"), cols = await d.env.sql.all<{ name: string }>("SELECT name FROM pragma_table_info('inbound_mail') WHERE name = 'settled_as'", []);
      expect(await has(d, t)).toBe(cols.length > 0);
    } finally { d.close(); }
  });

  it("Records says it under How long, in English and Dutch, with the copies that keep it longer", () => {
    const en = JSON.stringify(retention()), nl = JSON.stringify(retention(true));
    expect(en).toContain(`${MAIL_KEEP_DAYS} days after someone said so`);
    expect(en).toMatch(/An e-mail nobody looked at is never deleted/);
    expect(en).toMatch(/also when Purser refused it and nothing from it is in your books/);
    expect(nl).toMatch(/ook als Purser het weigerde en er niets uit in je boeken staat/);
    expect(nl).toContain(`${MAIL_KEEP_DAYS} dagen nadat iemand dat zei`);
  });
});
