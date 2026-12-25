// Denial of wallet, end to end (P18-022): an attacker who floods Purser Cloud with work that costs money (Claude calls
// from many addresses, all at once, each spending its whole ceiling) or fills a company's file storage, against the
// real reservation code over one database. Breaks if any cap is passed by any amount at any point (the pool's day, an
// address, a company, all time, the actions in flight), if another company's storage or spend is touched, or if the
// next day's budget lets the all-time cap be passed. Since 25 December also: text that costs a model far more than its
// length says is counted before it is sent, and what an action cost above its estimate is counted by every cap; the files
// and the mail of all companies together stop before the database that holds them does, the demo's companies long before,
// and the operator hears it.
import { describe, expect, it } from "vitest";
import { ensureSchema } from "../cloud/src/app.js";
import { sqliteSql } from "../cloud/src/node.js";
import { d1Spend } from "../cloud/src/engine/spend.js";
import { DEFAULT_PLATFORM_STORAGE, DEMO_STORAGE_QUOTA, mailRoom, PlatformStorageFull, platformStorageOf, QuotaExceeded, reserveStorage, storageUse } from "../cloud/src/storageQuota.js";
import { receiveEmail } from "../cloud/src/mail.js";
import { mailEndsTable } from "../cloud/src/mailEndsTable.js";
import { ClaudeReader, MODELS } from "../src/claude/reader.js";
import { actionBudget, budgetedClient, worstCaseMicros } from "../src/engine/budget.js";
import { promptSize } from "../src/lib/promptSize.js";
import { turnWorstMicros } from "../src/negotiate/claude.js";
import { openDb } from "../src/db/open.js";
import { testCloud } from "./support/cloud.js";
import { z } from "zod";
import type Anthropic from "@anthropic-ai/sdk";
import type { Sql } from "../cloud/src/store.js";

const DAY1 = new Date("2026-12-12T10:00:00Z");
const DAY2 = new Date("2026-12-13T10:00:00Z");
const CAPS = { claude: "on", cap_action_micros: 200_000, cap_company_micros: 50_000_000, cap_addr_micros: 600_000, cap_day_micros_public: 5_000_000, cap_all_micros: 8_000_000, max_inflight: 6 };
const spent = async (sql: Sql) => Object.fromEntries((await sql.all<{ scope: string; micros: number }>("SELECT scope, micros FROM try_spend")).map((r) => [r.scope, r.micros]));
async function fresh(): Promise<Sql> { const sql = sqliteSql(); await ensureSchema(sql); return sql; }

/** One attacker request: reserve, then spend the whole ceiling (the worst case), as fast as the attacker can. */
async function attack(sql: Sql, address: string, now: Date): Promise<string> {
  const r = await d1Spend(sql, CAPS, { tenantId: "t_try_public", pool: "public", address }, () => now).reserve();
  if (!r.ok) return r.reason;
  await r.reservation.settle(r.reservation.micros);
  return "spent";
}

describe("denial of wallet", () => {
  it("a flood of Claude calls from 300 addresses, 50 at once, never passes a cap; the next day the all-time cap still holds", async () => {
    const sql = await fresh();
    const reasons: Record<string, number> = {};
    for (let wave = 0; wave < 20; wave++) {
      const out = await Promise.all(Array.from({ length: 50 }, (_, i) => attack(sql, `addr-${(wave * 50 + i) % 300}`, DAY1)));
      for (const o of out) reasons[o] = (reasons[o] ?? 0) + 1;
      const s = await spent(sql);
      expect(s["day:public:2026-12-12"] ?? 0).toBeLessThanOrEqual(CAPS.cap_day_micros_public);
      expect(s.all ?? 0).toBeLessThanOrEqual(CAPS.cap_all_micros);
      for (const [k, v] of Object.entries(s)) if (k.startsWith("addr:")) expect(v, k).toBeLessThanOrEqual(CAPS.cap_addr_micros);
    }
    expect(reasons.spent! * CAPS.cap_action_micros).toBeLessThanOrEqual(CAPS.cap_day_micros_public);
    expect(reasons.pool_day_cap).toBeGreaterThan(0);
    // The next day the pool's day budget is new, but all time is not: the flood stops at the all-time cap.
    for (let wave = 0; wave < 20; wave++) await Promise.all(Array.from({ length: 50 }, (_, i) => attack(sql, `addr-b${wave * 50 + i}`, DAY2)));
    const s = await spent(sql);
    expect(s.all).toBeLessThanOrEqual(CAPS.cap_all_micros);
    expect(s["day:public:2026-12-13"]! + s["day:public:2026-12-12"]!).toBe(s.all);
    // Nothing is left in flight to be counted later.
    expect(await sql.all("SELECT id FROM try_resv WHERE state = 'open'")).toEqual([]);
  });

  it("one address alone is stopped at its own cap, leaving the pool to everyone else", async () => {
    const sql = await fresh();
    const out = await Promise.all(Array.from({ length: 40 }, () => attack(sql, "one-address", DAY1)));
    expect(out.filter((o) => o === "spent").length * CAPS.cap_action_micros).toBeLessThanOrEqual(CAPS.cap_addr_micros);
    expect(await attack(sql, "someone-else", DAY1)).toBe("spent");
  });

  it("uploads that would fill a company's storage, 200 at once, stop at the quota; another company is untouched", async () => {
    const sql = await fresh();
    const quota = { bytes: 50 * 1024 * 1024, files: 1_000 };
    const results = await Promise.allSettled(Array.from({ length: 200 }, () => reserveStorage(sql, "t_victim", 1024 * 1024, 1, DAY1, quota)));
    const stored = results.filter((r) => r.status === "fulfilled").length;
    expect(stored).toBe(50);
    expect(results.filter((r) => r.status === "rejected").every((r) => (r as PromiseRejectedResult).reason instanceof QuotaExceeded)).toBe(true);
    expect(await storageUse(sql, "t_victim")).toEqual({ bytes: 50 * 1024 * 1024, files: 50 });
    // Another company stores as before.
    await reserveStorage(sql, "t_other", 1024, 1, DAY1, quota);
    expect(await storageUse(sql, "t_other")).toEqual({ bytes: 1024, files: 1 });
  });
});

const MB = 1024 ** 2;
const demo = (sql: Sql, id: string) => sql.run("INSERT INTO try_companies (tenant_id, created_at, expires_at, pool, addr, visitor_sha256) VALUES (?, ?, ?, 'public', NULL, 'x')", [id, DAY1.toISOString(), DAY2.toISOString()]);

describe("text that costs more than its length says", () => {
  // Each a prompt an invoice can hold: the bytes are the most tokens a model can make of it.
  const DENSE = ["\u{1F9FE}".repeat(5_000), "\u0F40\u0F72".repeat(5_000), "\u4E2D\u6587".repeat(5_000)];

  it("counts every character outside ASCII as all its bytes, a token each; ordinary text as before", () => {
    for (const t of DENSE) expect(promptSize(t) / 3).toBeGreaterThanOrEqual(new TextEncoder().encode(t).length);
    expect(promptSize("Invoice 42, EUR 10.00\n")).toBe("Invoice 42, EUR 10.00\n".length);
    expect(promptSize("Café")).toBe(3 + 2 * 3);
    expect(promptSize("")).toBe(0);
  });

  it("a reader with little left does not send it, where the same length of plain text goes", async () => {
    let sent = 0;
    const client = { beta: { messages: { parse: async () => { sent++; throw new Error("down"); } } }, withOptions() { return this; } } as unknown as Anthropic;
    const read = async (document: string) => {
      const db = openDb(":memory:");
      try {
        // Room for this many characters of plain text, twice over.
        const budget = actionBudget(worstCaseMicros(MODELS.act, 1_000, 2 * (document.length + 6_000)));
        const r = new ClaudeReader(db, client, Date.now, {}, { budget, maxTokens: 1_000 });
        await r.ask({ task: "t", role: "act", actor: "system", instruction: "read", document, schema: z.object({ a: z.string() }) } as never, () => ({ a: "" }));
        return db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'claude.capped'").get() as { n: number };
      } finally { db.close(); }
    };
    expect(await read("a".repeat(DENSE[0]!.length))).toEqual({ n: 0 });
    const before = sent;
    expect(before).toBeGreaterThan(0);
    for (const t of DENSE) expect(await read(t)).toEqual({ n: 1 });
    expect(sent).toBe(before);
  });

  it("the agents' client and a negotiation's turn count it the same way", async () => {
    let sent = 0;
    const inner = { beta: { messages: { create: async () => { sent++; return {}; } } } } as unknown as Anthropic;
    const ask = (content: string) => budgetedClient(inner, actionBudget(worstCaseMicros(MODELS.classify, 2_000, 2 * (content.length + 500)))).beta.messages.create({ model: MODELS.classify, max_tokens: 2_000, messages: [{ role: "user", content }] } as never);
    await ask("a".repeat(20_000));
    await expect(ask("\u0F40".repeat(20_000))).rejects.toThrow(/action_budget/);
    expect(sent).toBe(1);
    expect(turnWorstMicros("", "\u0F40".repeat(1_000))).toBeGreaterThan(turnWorstMicros("", "a".repeat(5_000)));
  });

  it("an action that still cost more than it reserved is counted whole: the next is stopped by the caps, not by luck", async () => {
    const sql = await fresh();
    const one = () => d1Spend(sql, CAPS, { tenantId: "t_x", pool: "public", address: "a" }, () => DAY1).reserve();
    const r = await one();
    if (!r.ok) throw new Error(r.reason);
    expect(r.reservation.micros).toBe(200_000);
    await r.reservation.settle(700_000);
    const s = await spent(sql);
    expect([s.all, s["co:t_x"], s["addr:a:2026-12-12"], s["day:public:2026-12-12"]]).toEqual([700_000, 700_000, 700_000, 700_000]);
    expect(await one()).toEqual({ ok: false, reason: "address_cap" });
    // Settled once: a second word changes nothing.
    await r.reservation.settle(0);
    expect((await spent(sql)).all).toBe(700_000);
  });

  it("one closed as too old keeps its full amount, and what it cost above that is still added; a cost that is no number is the whole reservation", async () => {
    const sql = await fresh();
    const at = (now: Date) => d1Spend(sql, CAPS, { tenantId: "t_x", pool: "public", address: "a" }, () => now).reserve();
    const late = await at(DAY1), nan = await at(DAY1);
    if (!late.ok || !nan.ok) throw new Error("refused");
    await nan.reservation.settle(Number.NaN);
    expect((await spent(sql)).all).toBe(400_000);
    expect(await d1Spend(sql, CAPS, { tenantId: "t_y", pool: "public", address: "b" }, () => new Date(DAY1.getTime() + 11 * 60_000)).reserve()).toMatchObject({ ok: true });
    await late.reservation.settle(50_000); // closed at its full amount meanwhile: nothing comes back
    expect((await spent(sql)).all).toBe(600_000);
    await late.reservation.settle(250_000);
    expect((await spent(sql)).all).toBe(650_000);
  });
});

describe("the storage of every company together", () => {
  const P = { bytes: 100 * MB, demoBytes: 20 * MB };

  it("companies each within their own quota, at once, stop together at the ceiling; nothing they hold is lost and room given back is used again", async () => {
    const sql = await fresh();
    const out = await Promise.allSettled(Array.from({ length: 300 }, (_, i) => reserveStorage(sql, `t_${i % 30}`, MB, 1, DAY1, undefined, P)));
    expect(out.filter((r) => r.status === "fulfilled")).toHaveLength(100);
    const no = out.filter((r) => r.status === "rejected").map((r) => (r as PromiseRejectedResult).reason as unknown);
    expect(no.every((e) => e instanceof PlatformStorageFull && e.status === 503)).toBe(true);
    expect(await sql.first("SELECT SUM(bytes) AS b FROM storage_use")).toEqual({ b: 100 * MB });
    const back = (out.find((r) => r.status === "fulfilled") as PromiseFulfilledResult<() => Promise<void>>).value;
    await back();
    await reserveStorage(sql, "t_new", MB, 1, DAY1, undefined, P);
    await expect(reserveStorage(sql, "t_new", 1, 1, DAY1, undefined, P)).rejects.toThrow(/not store more files right now/);
  });

  it("a company at its own quota hears that, not the platform's words", async () => {
    const sql = await fresh();
    await reserveStorage(sql, "t_a", 5 * MB, 1, DAY1, { bytes: 5 * MB, files: 10 }, P);
    await expect(reserveStorage(sql, "t_a", 1, 1, DAY1, { bytes: 5 * MB, files: 10 }, P)).rejects.toMatchObject({ status: 413 });
  });

  it("demo companies, which anyone can start, stop at their own small part; a real company stores on", async () => {
    const sql = await fresh();
    for (let i = 0; i < 40; i++) await demo(sql, `d_${i}`);
    const out = await Promise.allSettled(Array.from({ length: 200 }, (_, i) => reserveStorage(sql, `d_${i % 40}`, MB, 1, DAY1, undefined, P)));
    expect(out.filter((r) => r.status === "fulfilled")).toHaveLength(20);
    await reserveStorage(sql, "t_real", 60 * MB, 1, DAY1, undefined, P);
    // And one demo company alone has a quota of its own.
    const other = await fresh();
    await demo(other, "d_one");
    await expect(reserveStorage(other, "d_one", DEMO_STORAGE_QUOTA.bytes + 1, 1, DAY1)).rejects.toMatchObject({ status: 413 });
    await expect(reserveStorage(other, "d_one", 1, DEMO_STORAGE_QUOTA.files + 1, DAY1)).rejects.toMatchObject({ status: 413 });
  });

  it("the operator hears it at four fifths and at the ceiling, once a day each, without a company's name", async () => {
    const sql = await fresh();
    const alarms = () => sql.all<{ detail_json: string; tenant_id: string | null }>("SELECT detail_json, tenant_id FROM security_log WHERE kind = 'integrity.alarm' ORDER BY at").catch(() => []);
    await reserveStorage(sql, "t_a", 79 * MB, 1, DAY1, undefined, P);
    expect(await alarms()).toHaveLength(0);
    for (let i = 0; i < 5; i++) await reserveStorage(sql, "t_a", MB, 1, DAY1, undefined, P);
    expect((await alarms()).map((a) => [a.tenant_id, JSON.parse(a.detail_json) as unknown])).toEqual([[null, { what: "storage_platform_near_full", used_mb: 80, most_mb: 100, refused: "no" }]]);
    for (let i = 0; i < 5; i++) await expect(reserveStorage(sql, "t_b", 90 * MB, 1, DAY1, undefined, P)).rejects.toThrow(PlatformStorageFull);
    expect(await alarms()).toHaveLength(2);
    await expect(reserveStorage(sql, "t_b", 90 * MB, 1, DAY2, undefined, P)).rejects.toThrow(PlatformStorageFull);
    expect(await alarms()).toHaveLength(3);
  });

  it("strangers mailing files for days: refused at the company's quota and at the ceiling, uploads count the mail, and mail deleted makes room", async () => {
    const c = testCloud();
    try {
      const sql = c.env.sql;
      const m = await c.tenant("mill"), o = await c.tenant("oven");
      let n = 0;
      const mail = async (to: string, storage: NonNullable<Parameters<typeof receiveEmail>[3]["storage"]>, day = DAY1) => {
        let said = "";
        const raw = new TextEncoder().encode(`From: a@b.example\r\nSubject: ${++n}\r\n\r\n${"x".repeat(10_000)}`);
        const r = await receiveEmail(sql, c.env.blobs, { from: "a@b.example", to: `${to}@in.purser.test`, raw, rawSize: raw.length, setReject: (w) => { said = w; } }, { domain: "in.purser.test", now: day, storage });
        return { ...r, said };
      };
      const small = { company: { bytes: 35_000, files: 100 }, platform: { bytes: 55_000, demoBytes: 0 } };
      for (let i = 0; i < 3; i++) expect(await mail("mill", small)).toMatchObject({ queued: true });
      const no = await mail("mill", small);
      expect(no).toMatchObject({ queued: false, said: "this address cannot take mail right now; try again later" });
      // What was refused is nowhere: no row, no file, and the day's count given back.
      expect(await sql.first("SELECT COUNT(*) AS n FROM inbound_mail WHERE tenant_id = ?", [m.id])).toEqual({ n: 3 });
      // Every company together: two more for another company, then the ceiling, for mail and for an upload alike.
      expect((await mail("oven", small)).queued).toBe(true);
      expect((await mail("oven", small)).queued).toBe(true);
      expect((await mail("oven", small)).queued).toBe(false);
      await expect(reserveStorage(sql, o.id, 10_000, 1, DAY1, undefined, small.platform)).rejects.toThrow(PlatformStorageFull);
      await sql.run("DELETE FROM inbound_mail WHERE tenant_id = ?", [m.id]);
      await reserveStorage(sql, o.id, 10_000, 1, DAY1, undefined, small.platform);
    } finally { c.close(); }
  });

  it("a company whose mail is refused for lack of room hears it, once a day, in its own events; the sender does not hear why, another company hears nothing", async () => {
    const c = testCloud();
    try {
      const sql = c.env.sql, m = await c.tenant("mill"), o = await c.tenant("oven");
      let n = 0;
      const mail = async (day: Date) => {
        const raw = new TextEncoder().encode(`From: a@b.example\r\nSubject: ${++n}\r\n\r\n${"x".repeat(10_000)}`);
        return receiveEmail(sql, c.env.blobs, { from: "a@b.example", to: "mill@in.purser.test", raw, rawSize: raw.length, setReject: () => undefined }, { domain: "in.purser.test", now: day, storage: { company: { bytes: 5_000, files: 10 } } });
      };
      const told = (id: string) => sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'mail.no_room'", [id]);
      for (let i = 0; i < 3; i++) expect(await mail(DAY1)).toEqual({ queued: false, reason: "this address cannot take mail right now; try again later" });
      expect(await told(m.id)).toHaveLength(1);
      expect((await told(m.id))[0]!.detail_json).not.toContain("a@b.example");
      await mail(DAY2);
      expect(await told(m.id)).toHaveLength(2);
      expect(await told(o.id)).toEqual([]);
    } finally { c.close(); }
  });

  it("a message deleted later makes room although its row stays, and a demo company's mail counts in the demo's part", async () => {
    const sql = await fresh();
    const mail = (tenant: string, id: string, size: number) => sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status) VALUES (?, ?, 'k', ?, ?, ?, 'done')", [tenant, id, id, size, DAY1.toISOString()]);
    await mail("t_a", "m_1", 100 * MB);
    expect(await mailRoom(sql, "t_a", MB, DAY1, undefined, P)).toBe(false);
    await expect(reserveStorage(sql, "t_b", MB, 1, DAY1, undefined, P)).rejects.toThrow(PlatformStorageFull);
    // The daily job (cloud/src/mailEnds.ts) deletes the message and writes that down; the row is a record and stays.
    await mailEndsTable(sql);
    await sql.run("INSERT INTO mail_ends (tenant_id, mail_id, deleted_at) VALUES ('t_a', 'm_1', ?)", [DAY2.toISOString()]);
    expect(await mailRoom(sql, "t_a", MB, DAY2, { bytes: 50 * MB, files: 10 }, P)).toBe(true);
    await reserveStorage(sql, "t_b", MB, 1, DAY2, undefined, P);
    // Another company's mail of the same id is not taken for the deleted one.
    await mail("t_c", "m_1", 99 * MB);
    await expect(reserveStorage(sql, "t_b", MB, 1, DAY2, undefined, P)).rejects.toThrow(PlatformStorageFull);
    await sql.run("DELETE FROM inbound_mail WHERE tenant_id = 't_c'");
    await demo(sql, "d_1"); await demo(sql, "d_2");
    await mail("d_1", "m_2", 20 * MB);
    expect(await mailRoom(sql, "d_2", MB, DAY1, undefined, P)).toBe(false);
    await expect(reserveStorage(sql, "d_2", MB, 1, DAY1, undefined, P)).rejects.toThrow(PlatformStorageFull);
    expect(await mailRoom(sql, "t_a", MB, DAY1, undefined, P)).toBe(true);
  });

  it("through the API: a full platform answers 503 and keeps nothing; the runner may send it again", async () => {
    const c = testCloud();
    try {
      const t = await c.tenant("alpha");
      c.env.platformStorage = { bytes: 1_000, demoBytes: 0 };
      const bytes = Buffer.alloc(2_000, 7);
      const sha256 = (await import("node:crypto")).createHash("sha256").update(bytes).digest("hex");
      const push = () => c.req("POST", "/v1/sync", { key: t.key, body: { documents: [{ sha256, filename: "a.pdf", mime: "application/pdf", base64: bytes.toString("base64") }] } });
      const r = await push();
      expect(r.status).toBe(503);
      expect(r.json).toMatchObject({ code: "storage_full", error: expect.stringMatching(/nothing was stored/) as string });
      expect(await c.env.sql.all("SELECT sha256 FROM documents WHERE tenant_id = ?", [t.id])).toEqual([]);
      c.env.platformStorage = undefined;
      expect((await push()).status).toBe(200);
    } finally { c.close(); }
  });

  it("the ceiling is the Worker's var in MB, and a var that is no number leaves the default, never none", () => {
    expect(platformStorageOf("300")).toEqual({ bytes: 300 * MB, demoBytes: 60 * MB });
    for (const bad of [undefined, "", "0", "-1", "5e9", "lots", "1.5"]) expect(platformStorageOf(bad)).toEqual(DEFAULT_PLATFORM_STORAGE);
  });
});
